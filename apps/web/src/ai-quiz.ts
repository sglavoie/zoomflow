import type { Board } from '@zoomflow/core';
import type { setupAiAssistant } from './ai-assistant';
import { aiFailure } from './ai-errors';
import { breadcrumb, describeFocus, focusKind, focusTitle, type AskTarget, type FocusOptions } from './ai-focus';
import { renderMarkdown } from './ai-markdown';
import { quizMastery, type MasteryLevel } from './quiz-mastery';
import { acceptItems, answerText, boardFormats, boardOrder, describeQuizBoard, gradeLocally, priorities, questionBudget, quizPrompt,
  type QuizItem, type RawQuizItem } from './quiz-model';
import type { PaneScope } from './pane-scope';

type Assistant = ReturnType<typeof setupAiAssistant>;

export type QuizHost = {
  assistant: () => Assistant | undefined;
  boards: () => ReadonlyMap<string, Board>;
  names: () => ReadonlyMap<string, string> | undefined;
  /** The document's key: mastery and saved sessions stay with their document. */
  document: () => string | undefined;
  files: () => Pick<FocusOptions, 'files' | 'resolveFile'> | undefined;
  /** Show `board` on the canvas. */
  navigate: (board: string) => Promise<void>;
  /** The board on view. */
  current: () => string | undefined;
  /** Drawn shapes and connections, which the quiz blanks and highlights. */
  stage: HTMLElement;
  /** Open the Ask AI card on `target` with `question` ready to send. */
  askWhy: (target: AskTarget, question: string) => void;
  /** Project files the document links to, which a session can continue into. */
  linkedFiles: () => { path: string; label: string }[];
  openFile: (path: string) => void;
  status: (message: string, kind?: 'info' | 'error') => void;
};

type Phase = 'idle' | 'loading' | 'asking' | 'grading' | 'feedback' | 'done';
type Feedback = { correct: boolean; verdict?: 'correct' | 'partly' | 'incorrect'; text: string; answer: string; given: string };
/** A session as it is saved, so the learner can come back to the same board and question. */
type Session = { document: string; order: string[]; board: number; items: QuizItem[]; position: number; revealed: string[];
  right: number; asked: number; skipped: string[]; at: number };

const SESSION_KEY = 'zoomflow.quiz-session.v1';
/** A board whose shapes are all known gets no questions when it was checked within this time. */
const RECENT_MS = 24 * 60 * 60 * 1000;

function loadSessions(): Record<string, Session> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SESSION_KEY) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, Session> : {};
  } catch { return {}; }
}
function saveSession(document: string, session: Session | undefined) {
  const sessions = loadSessions();
  if (session) sessions[document] = session; else delete sessions[document];
  const kept = Object.entries(sessions).sort((a, b) => b[1].at - a[1].at).slice(0, 20);
  try { localStorage.setItem(SESSION_KEY, JSON.stringify(Object.fromEntries(kept))); } catch { /* The session still runs. */ }
}
const validSession = (value: Session | undefined, document: string): value is Session => Boolean(value) && value!.document === document
  && Array.isArray(value!.order) && Array.isArray(value!.items) && Array.isArray(value!.revealed) && typeof value!.board === 'number'
  && typeof value!.position === 'number' && Array.isArray(value!.skipped ?? []);

const KIND_NAMES: Record<QuizItem['kind'], string> = { label: 'Name the hidden shape', next: 'What comes next?', choice: 'Multiple choice', explain: 'Explain in your words' };

/** The Quiz tab of the AI panel: a session that walks the document's boards on the canvas, asking AI-written questions
 * that the diagram itself grades, and remembers what the learner knows. */
export function setupAiQuiz(scope: PaneScope, panel: HTMLDetailsElement, host: QuizHost) {
  const mastery = quizMastery();
  const form = panel.querySelector<HTMLFormElement>('[data-part="ai-form"]')!;
  const tabs = document.createElement('div');
  tabs.className = 'ai-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'AI tools');
  const askTab = document.createElement('button');
  const quizTab = document.createElement('button');
  const section = document.createElement('section');
  section.className = 'ai-quiz';
  section.id = scope.id('ai-quiz');
  section.hidden = true;
  form.id ||= scope.id('ai-form');
  for (const [tab, label, controls] of [[askTab, 'Ask', form.id], [quizTab, 'Quiz', section.id]] as const) {
    tab.type = 'button';
    tab.className = 'ai-tab';
    tab.id = scope.id(`ai-tab-${label.toLowerCase()}`);
    tab.textContent = label;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', controls);
    tabs.append(tab);
  }
  form.setAttribute('role', 'tabpanel');
  form.setAttribute('aria-labelledby', askTab.id);
  section.setAttribute('role', 'tabpanel');
  section.setAttribute('aria-labelledby', quizTab.id);
  panel.querySelector(':scope > summary')!.after(tabs);
  form.after(section);

  function selectTab(quiz: boolean, focus = false) {
    askTab.setAttribute('aria-selected', String(!quiz));
    quizTab.setAttribute('aria-selected', String(quiz));
    askTab.tabIndex = quiz ? -1 : 0;
    quizTab.tabIndex = quiz ? 0 : -1;
    form.hidden = quiz;
    section.hidden = !quiz;
    panel.dataset.tab = quiz ? 'quiz' : 'ask';
    if (focus) (quiz ? quizTab : askTab).focus();
    if (quiz) { if (phase === 'idle' || phase === 'done') render(); void checkReady(); }
  }
  askTab.addEventListener('click', () => selectTab(false));
  quizTab.addEventListener('click', () => selectTab(true));
  tabs.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    selectTab(event.key === 'ArrowRight' || event.key === 'End' ? true : event.key === 'ArrowLeft' || event.key === 'Home' ? false : !section.hidden, true);
  });

  let phase: Phase = 'idle';
  let session: Session | undefined;
  let feedback: Feedback | undefined;
  let active: AbortController | undefined;
  let ready = false;
  let message: { text: string; kind: 'info' | 'error' | 'pending' } | undefined;
  /** A session moving into a linked file keeps its score. */
  let carry: { right: number; asked: number; from: ReadonlyMap<string, Board> } | undefined;

  const item = () => session && phase !== 'loading' ? session.items[session.position] : undefined;
  const boardId = () => session?.order[session.board];
  const persist = () => { if (session) { session.at = Date.now(); saveSession(session.document, session); } };

  // ---- Canvas: blank labels on the board being quizzed and mark the element asked about. ----
  let blanking: { board: string; revealed: Set<string> } | undefined;
  let marked: AskTarget | undefined;
  const saved = new WeakMap<Element, string | null>();
  function paint() {
    observer.disconnect();
    const blank = blanking;
    for (const node of host.stage.querySelectorAll<SVGElement>('[data-quiz-blank]')) {
      if (blank && (!node.dataset.shapeBoard || node.dataset.shapeBoard === blank.board) && !blank.revealed.has(node.dataset.shapeId!)) continue;
      node.removeAttribute('data-quiz-blank');
      if (saved.has(node)) {
        const label = saved.get(node);
        if (label === null) node.removeAttribute('aria-label'); else node.setAttribute('aria-label', label!);
        saved.delete(node);
      }
    }
    if (blank) {
      for (const node of host.stage.querySelectorAll<SVGElement>('[data-shape-id]')) {
        if (node.dataset.shapeBoard && node.dataset.shapeBoard !== blank.board) continue;
        if (blank.revealed.has(node.dataset.shapeId!) || node.hasAttribute('data-quiz-blank')) continue;
        node.setAttribute('data-quiz-blank', '');
        // A screen reader would read the hidden label out.
        if (!saved.has(node)) saved.set(node, node.getAttribute('aria-label'));
        if (node.hasAttribute('aria-label')) node.setAttribute('aria-label', 'Hidden shape');
      }
    }
    for (const node of host.stage.querySelectorAll('.zf-quiz-target')) node.classList.remove('zf-quiz-target');
    if (marked) {
      const selector = marked.kind === 'shape' ? '[data-shape-id]' : '[data-connection-id]';
      for (const node of host.stage.querySelectorAll<SVGElement>(selector)) {
        const id = marked.kind === 'shape' ? node.dataset.shapeId : node.dataset.connectionId;
        const board = marked.kind === 'shape' ? node.dataset.shapeBoard : node.dataset.connectionBoard;
        if (id === marked.id && (!board || board === marked.board)) node.classList.add('zf-quiz-target');
      }
    }
    host.stage.toggleAttribute('data-quiz', Boolean(blanking || marked));
    // The source names every shape, so it stays out of sight while labels are hidden.
    scope.root.toggleAttribute('data-quiz-hiding', Boolean(blank));
    const editor = scope.part('editor');
    if (editor) editor.inert = Boolean(blank);
    observe();
  }
  // The canvas redraws on navigation and edits; paint the quiz back onto the new drawing.
  const observer = new MutationObserver(() => paint());
  const observe = () => { if (blanking || marked) observer.observe(host.stage, { childList: true, subtree: true }); };
  function clearCanvas() { blanking = undefined; marked = undefined; paint(); }

  // ---- Panel rendering ----
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (text: string, run: () => void, className = '') => {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', run);
    return node;
  };
  const trail = (board: string) => breadcrumb(board, host.boards(), host.names()).join(' › ');

  function statusLine() {
    const line = el('p', 'ai-quiz-status');
    line.setAttribute('role', message?.kind === 'error' ? 'alert' : 'status');
    if (message) { line.textContent = message.text; line.dataset.kind = message.kind; }
    return line;
  }

  function boardRows() {
    const boards = host.boards();
    const key = host.document();
    const list = el('ul', 'ai-quiz-boards');
    list.setAttribute('aria-label', 'Progress by board');
    if (!key) return list;
    for (const id of boardOrder(boards)) {
      const board = boards.get(id)!;
      const levels = mastery.levels(key, id);
      const shapes = board.diagram.shapes.length;
      const count = (level: MasteryLevel) => board.diagram.shapes.filter(shape => (levels.get(shape.id) ?? 'unseen') === level).length;
      const known = count('known');
      const shaky = count('shaky');
      const row = el('li');
      const name = el('span', 'ai-quiz-board-name', trail(id));
      const meter = el('span', 'ai-quiz-meter');
      meter.setAttribute('aria-hidden', 'true');
      const fill = el('span', 'ai-quiz-meter-known');
      fill.style.width = `${(known / shapes) * 100}%`;
      const weak = el('span', 'ai-quiz-meter-shaky');
      weak.style.width = `${(shaky / shapes) * 100}%`;
      meter.append(fill, weak);
      const summary = el('span', 'ai-quiz-board-count', `${known}/${shapes} known${shaky ? ` · ${shaky} to review` : ''}`);
      row.append(name, meter, summary);
      list.append(row);
    }
    return list;
  }

  function weakSpots() {
    const boards = host.boards();
    const key = host.document();
    if (!key) return;
    const names: string[] = [];
    for (const id of boardOrder(boards)) {
      const levels = mastery.levels(key, id);
      for (const shape of boards.get(id)!.diagram.shapes) if (levels.get(shape.id) === 'shaky') names.push(focusTitle({ kind: 'shape', board: id, id: shape.id }, boards));
    }
    if (!names.length) return;
    const box = el('div', 'ai-quiz-weak');
    box.append(el('h4', undefined, 'To review'), el('p', undefined, names.slice(0, 12).join(', ') + (names.length > 12 ? `, and ${names.length - 12} more` : '')));
    return box;
  }

  function renderIdle(done: boolean) {
    const key = host.document();
    const stored = key ? loadSessions()[key] : undefined;
    const resumable = key && validSession(stored, key) ? stored : undefined;
    const parts: HTMLElement[] = [];
    if (done && session) {
      const summary = el('div', 'ai-quiz-summary');
      summary.append(el('h4', undefined, 'Quiz complete'),
        el('p', undefined, session.asked ? `${session.right} of ${session.asked} right across ${session.order.length} board${session.order.length === 1 ? '' : 's'}.` : 'No questions were asked.'));
      parts.push(summary);
    } else {
      parts.push(el('p', 'ai-quiz-intro', 'Test yourself on this diagram. The AI writes questions board by board, the canvas follows along, and the diagram checks your answers. What you miss comes back first next time.'));
    }
    const actions = el('div', 'ai-quiz-actions');
    const begin = button(resumable && !done ? 'Start over' : done ? 'Quiz again' : 'Start quiz', () => void start(), resumable && !done ? '' : 'button-primary');
    begin.disabled = !ready || !key || !boardOrder(host.boards()).length;
    if (resumable && !done) {
      const where = resumable.order[resumable.board];
      const resume = button(`Resume${where && host.boards().has(where) ? ` on ${trail(where)}` : ''}`, () => void resumeSession(resumable), 'button-primary');
      resume.disabled = !ready;
      actions.append(resume);
    }
    actions.append(begin);
    if (done) {
      const files = host.linkedFiles();
      for (const file of files.slice(0, 4)) actions.append(button(`Continue in ${file.label}`, () => continueIn(file.path)));
    }
    parts.push(actions, statusLine());
    if (key && boardOrder(host.boards()).length) {
      parts.push(boardRows());
      const weak = weakSpots();
      if (weak) parts.push(weak);
      parts.push(button('Reset progress', () => {
        mastery.clear(key);
        saveSession(key, undefined);
        message = { text: 'Quiz progress for this diagram was reset.', kind: 'info' };
        render();
      }, 'button-quiet ai-quiz-reset'));
    } else if (key) {
      parts.push(el('p', 'ai-quiz-intro', 'Add at least two shapes to a board to quiz on it.'));
    }
    section.replaceChildren(...parts);
  }

  function header() {
    const head = el('div', 'ai-quiz-head');
    const board = boardId();
    const where = el('p', 'ai-quiz-where', board ? trail(board) : '');
    const progress = el('p', 'ai-quiz-progress');
    if (session) {
      const total = session.items.length;
      progress.textContent = `Board ${session.board + 1} of ${session.order.length}${total ? ` · Question ${Math.min(session.position + 1, total)} of ${total}` : ''} · ${session.right}/${session.asked} right`;
    }
    const controls = el('div', 'ai-quiz-controls');
    controls.append(button('Skip board', skipBoard, 'button-quiet'), button('End quiz', () => end(), 'button-quiet'));
    head.append(where, progress, controls);
    return head;
  }

  function renderQuestion(current: QuizItem) {
    const card = el('form', 'ai-quiz-card');
    card.setAttribute('aria-label', 'Quiz question');
    const kind = el('p', 'ai-quiz-kind', current.retry ? `${KIND_NAMES[current.kind]} · again` : KIND_NAMES[current.kind]);
    const question = el('p', 'ai-quiz-question', current.question);
    question.id = scope.id('ai-quiz-question');
    card.append(kind, question);
    if (current.kind === 'next' && current.branch) card.append(el('p', 'ai-quiz-hint', `Follow the “${current.branch}” branch.`));
    const busy = phase === 'grading';
    let submit: () => void;
    if (current.options) {
      const group = el('div', 'ai-quiz-options');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-labelledby', question.id);
      for (const option of current.options) {
        const choice = button(option.label, () => answer(option.id, option.label), 'ai-quiz-option');
        choice.disabled = busy;
        group.append(choice);
      }
      card.append(group);
      submit = () => {};
    } else {
      const multiline = current.kind === 'explain';
      const input = multiline ? el('textarea', 'ai-quiz-input') : el('input', 'ai-quiz-input');
      if (input instanceof HTMLInputElement) { input.type = 'text'; input.autocomplete = 'off'; input.spellcheck = false; }
      else input.rows = 3;
      input.setAttribute('aria-labelledby', question.id);
      input.placeholder = multiline ? 'Answer in your own words… (⌘Enter or Ctrl+Enter)' : 'Type the label… (Enter)';
      input.maxLength = multiline ? 4000 : 300;
      input.disabled = busy;
      const send = el('button', 'button-primary', busy ? 'Grading…' : 'Check');
      send.type = 'submit';
      send.disabled = busy;
      submit = () => { const value = input.value.trim(); if (value) void answer(value, value); };
      if (multiline) input.addEventListener('keydown', (keyEvent) => {
        const event = keyEvent as KeyboardEvent;
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.isComposing) { event.preventDefault(); submit(); }
      });
      const row = el('div', 'ai-quiz-answer');
      row.append(input, send);
      card.append(row);
      queueMicrotask(() => { if (!busy && section.contains(input)) input.focus({ preventScroll: true }); });
    }
    card.addEventListener('submit', event => { event.preventDefault(); submit(); });
    const footer = el('div', 'ai-quiz-actions');
    const skip = button(busy ? 'Cancel' : 'Skip question', () => busy ? active?.abort() : advance(false), 'button-quiet');
    footer.append(skip);
    card.append(footer);
    return card;
  }

  function renderFeedback(current: QuizItem, result: Feedback) {
    const card = el('div', 'ai-quiz-card ai-quiz-feedback');
    card.dataset.result = result.verdict ?? (result.correct ? 'correct' : 'incorrect');
    const verdict = el('p', 'ai-quiz-verdict', result.verdict === 'partly' ? 'Partly right' : result.correct ? 'Correct' : 'Not quite');
    verdict.setAttribute('role', 'status');
    card.append(el('p', 'ai-quiz-question', current.question), verdict);
    if (current.kind !== 'explain' && !result.correct) {
      const line = el('p', 'ai-quiz-answer-line');
      line.append('Answer: ', el('strong', undefined, result.answer));
      if (result.given) line.append(` · you said ${result.given}`);
      card.append(line);
    }
    if (result.text) {
      const body = el('div', 'ai-quiz-explanation');
      body.append(renderMarkdown(result.text));
      card.append(body);
    }
    const actions = el('div', 'ai-quiz-actions');
    const last = session!.position + 1 >= session!.items.length;
    const next = button(last ? (session!.board + 1 >= session!.order.length ? 'Finish' : 'Next board') : 'Next question', () => advance(true), 'button-primary');
    actions.append(next);
    if (current.kind === 'label' && !result.correct && result.given) {
      actions.append(button('I was right', () => overrule(current), 'button-quiet'));
    }
    actions.append(button('Ask why', () => {
      const why = current.kind === 'explain' ? `I answered “${result.given}” to “${current.question}”. Can you explain it more?`
        : `In the quiz, “${current.question}” The answer is ${result.answer}. Why?`;
      host.askWhy(current.target, why);
    }, 'button-quiet'));
    card.append(actions);
    queueMicrotask(() => { if (section.contains(next)) next.focus({ preventScroll: true }); });
    return card;
  }

  function render() {
    if (phase === 'idle' || phase === 'done') { renderIdle(phase === 'done'); return; }
    const parts: HTMLElement[] = [header()];
    const current = item();
    if (phase === 'loading') {
      const loading = el('div', 'ai-quiz-card ai-quiz-loading');
      loading.append(el('p', undefined, `Writing questions for ${boardId() ? trail(boardId()!) : 'this board'}…`), button('Cancel', () => active?.abort(), 'button-quiet'));
      parts.push(loading);
    } else if (current && phase === 'feedback' && feedback) parts.push(renderFeedback(current, feedback));
    else if (current) parts.push(renderQuestion(current));
    parts.push(statusLine());
    section.replaceChildren(...parts);
  }

  // ---- Session flow ----
  async function checkReady() {
    const assistant = host.assistant();
    if (!assistant) { ready = false; message = { text: 'AI is not available for this pane.', kind: 'error' }; render(); return; }
    const result = await assistant.availability();
    ready = result.available;
    if (!ready) message = { text: result.message || 'AI is unavailable.', kind: result.unsupported ? 'info' : 'error' };
    else if (message?.text === result.message) message = undefined;
    if (phase === 'idle' || phase === 'done') render();
  }

  async function start() {
    const key = host.document();
    if (!key || !ready) return;
    active?.abort();
    const order = boardOrder(host.boards());
    if (!order.length) return;
    session = { document: key, order, board: 0, items: [], position: 0, revealed: [], right: carry?.right ?? 0, asked: carry?.asked ?? 0, skipped: [], at: Date.now() };
    carry = undefined;
    message = undefined;
    await enterBoard();
  }

  async function resumeSession(stored: Session) {
    const boards = host.boards();
    session = { ...stored, order: stored.order.filter(id => boards.has(id)), skipped: stored.skipped ?? [] };
    if (!session.order.length) { await start(); return; }
    session.board = Math.min(session.board, session.order.length - 1);
    message = undefined;
    // Questions about shapes that were removed since cannot be asked.
    session.items = session.items.filter(entry => focusKind(entry.target, boards));
    if (!session.items.length || session.position >= session.items.length) { session.items = []; await enterBoard(); return; }
    await showBoard();
    ask();
  }

  async function showBoard() {
    const board = boardId();
    if (!board || !session) return;
    if (host.current() !== board) await host.navigate(board);
    blanking = session.items.slice(session.position).some(entry => entry.kind === 'label') ? { board, revealed: new Set(session.revealed) } : undefined;
    paint();
  }

  async function enterBoard() {
    const current = session;
    if (!current) return;
    const assistant = host.assistant();
    const boards = host.boards();
    for (;;) {
      const id = current.order[current.board];
      if (!id) { finish(); return; }
      const board = boards.get(id);
      const levels = mastery.levels(current.document, id);
      const last = mastery.lastChecked(current.document, id);
      const budget = board ? questionBudget(board, levels, last !== undefined && Date.now() - last < RECENT_MS) : 0;
      if (budget > 0) break;
      current.skipped.push(id);
      current.board++;
    }
    const id = current.order[current.board]!;
    const board = boards.get(id)!;
    current.items = [];
    current.position = 0;
    current.revealed = [];
    feedback = undefined;
    phase = 'loading';
    marked = undefined;
    blanking = undefined;
    render();
    persist();
    const navigation = host.current() !== id ? host.navigate(id) : Promise.resolve();
    if (!assistant) { phase = 'idle'; render(); return; }
    const controller = active = new AbortController();
    try {
      const levels = mastery.levels(current.document, id);
      const budget = questionBudget(board, levels, false);
      const focus = describeQuizBoard(board, breadcrumb(id, boards, host.names()), levels);
      const data = await assistant.quiz('quiz', quizPrompt(budget, boardFormats(board), priorities(board, levels)), focus, id, controller.signal);
      await navigation;
      if (session !== current || controller.signal.aborted) return;
      const items = acceptItems(Array.isArray(data.items) ? data.items as RawQuizItem[] : [], host.boards().get(id) ?? board).slice(0, budget);
      if (!items.length) {
        message = { text: `The AI's questions for ${trail(id)} did not match the diagram, so that board was skipped.`, kind: 'info' };
        current.board++;
        await enterBoard();
        return;
      }
      current.items = items;
      phase = 'asking';
      await showBoard();
      persist();
      ask();
    } catch (error) {
      // Skipping the board starts the next one at once; this request's failure no longer matters.
      if (session !== current || active !== controller) return;
      phase = 'idle';
      if (controller.signal.aborted) message = { text: 'Quiz paused. Resume to pick up on this board.', kind: 'info' };
      else message = { text: aiFailure(error).message, kind: 'error' };
      clearCanvas();
      render();
    } finally { if (active === controller) active = undefined; }
  }

  function ask() {
    if (!session) return;
    const current = item();
    if (!current) { void nextBoard(); return; }
    if (!focusKind(current.target, host.boards())) { session.position++; ask(); return; }
    phase = 'asking';
    feedback = undefined;
    // A choice names the target in its answer, so marking it would give the answer away.
    marked = current.kind === 'choice' ? undefined : current.target;
    // Once the label questions are done, the board fills back in for the rest.
    if (blanking && current.kind !== 'label') blanking = undefined;
    paint();
    render();
  }

  async function answer(value: string, shown: string) {
    const current = item();
    if (!session || !current || phase !== 'asking') return;
    const owner = session;
    let result: Feedback;
    const boards = host.boards();
    if (current.kind === 'explain') {
      const assistant = host.assistant();
      const focus = describeFocus(current.target, boards, { names: host.names(), ...host.files() });
      if (!assistant || !focus) { message = { text: 'This element is no longer on the diagram, so the question was skipped.', kind: 'info' }; advance(false); return; }
      phase = 'grading';
      render();
      const controller = active = new AbortController();
      try {
        const data = await assistant.quiz('grade', `Question: ${current.question}\nLearner's answer: ${value}`, focus, current.board, controller.signal);
        if (session !== owner) return;
        const verdict = data.verdict === 'correct' || data.verdict === 'partly' ? data.verdict : 'incorrect';
        result = { correct: verdict === 'correct', verdict, text: typeof data.feedback === 'string' ? data.feedback : current.explanation, answer: '', given: value };
      } catch (error) {
        if (session !== owner || active !== controller) return;
        phase = 'asking';
        message = controller.signal.aborted ? { text: 'Grading canceled. Answer again or skip the question.', kind: 'info' } : { text: aiFailure(error).message, kind: 'error' };
        render();
        return;
      } finally { if (active === controller) active = undefined; }
    } else {
      const correct = gradeLocally(current, value);
      result = { correct, text: current.explanation, answer: answerText(current, boards), given: current.kind === 'label' ? shown : correct ? '' : shown };
    }
    message = undefined;
    record(current, result.correct, result.verdict !== 'partly');
    if (current.kind === 'label') { session.revealed.push(current.target.id); blanking?.revealed.add(current.target.id); paint(); }
    feedback = result;
    phase = 'feedback';
    persist();
    render();
  }

  /** Count an answer. A miss comes back once, later on the same board; a partly right explanation does not. */
  function record(current: QuizItem, correct: boolean, retry = true) {
    if (!session) return;
    mastery.record(session.document, current.target, correct);
    session.asked++;
    if (correct) session.right++;
    else if (retry && !current.retry) session.items.push({ ...current, retry: true });
  }

  /** The learner says a typed label was right after all: count it right and drop the retry it earned. */
  function overrule(current: QuizItem) {
    if (!session || !feedback) return;
    session.right++;
    mastery.record(session.document, current.target, true);
    const retry = session.items.findIndex((entry, index) => index > session!.position && entry.retry && entry.target.id === current.target.id && entry.kind === current.kind);
    if (retry >= 0) session.items.splice(retry, 1);
    feedback = { ...feedback, correct: true, text: current.explanation };
    persist();
    render();
  }

  function advance(answered: boolean) {
    if (!session) return;
    if (!answered) {
      // A skipped label is shown, so the board can fill back in.
      const current = item();
      if (current?.kind === 'label') { session.revealed.push(current.target.id); blanking?.revealed.add(current.target.id); }
    }
    session.position++;
    persist();
    if (session.position >= session.items.length) void nextBoard(); else ask();
  }

  async function nextBoard() {
    if (!session) return;
    clearCanvas();
    session.board++;
    session.items = [];
    session.position = 0;
    persist();
    await enterBoard();
  }

  function skipBoard() {
    active?.abort();
    if (session) void nextBoard();
  }

  function finish() {
    if (!session) return;
    clearCanvas();
    saveSession(session.document, undefined);
    phase = 'done';
    if (session.skipped.length) message = { text: `Skipped ${session.skipped.length} board${session.skipped.length === 1 ? '' : 's'} you already know well.`, kind: 'info' };
    host.status(`Quiz complete: ${session.right} of ${session.asked} right.`);
    render();
  }

  function end(keep = true) {
    active?.abort();
    clearCanvas();
    if (session && keep && phase !== 'done') persist();
    phase = 'idle';
    feedback = undefined;
    render();
  }

  function continueIn(path: string) {
    if (!session) return;
    carry = { right: session.right, asked: session.asked, from: host.boards() };
    phase = 'idle';
    session = undefined;
    message = { text: 'Opening the linked diagram…', kind: 'pending' };
    render();
    host.openFile(path);
  }

  /** After a linked file opens, wait for its boards, then carry on quizzing there. */
  async function carryOn() {
    const pending = carry;
    if (!pending) return;
    for (let waited = 0; waited < 15_000; waited += 150) {
      await new Promise(resolve => setTimeout(resolve, 150));
      if (carry !== pending) return;
      if (host.boards() !== pending.from && host.boards().size && host.document()) { await start(); return; }
    }
    carry = undefined;
    message = { text: 'The linked diagram did not finish loading. Start the quiz again there.', kind: 'error' };
    render();
  }

  selectTab(false);
  return {
    /** Open the panel on the Quiz tab. */
    open() { panel.open = true; selectTab(true, true); panel.scrollIntoView({ block: 'nearest' }); },
    /** The pane shows another document: stop asking, keep the session to resume. */
    documentSwitched() {
      const moving = carry;
      end();
      session = undefined;
      phase = 'idle';
      message = moving ? message : undefined;
      render();
      if (moving) void carryOn();
    },
    isRunning: () => phase !== 'idle' && phase !== 'done',
    dispose() { active?.abort(); observer.disconnect(); clearCanvas(); tabs.remove(); section.remove(); },
  };
}
