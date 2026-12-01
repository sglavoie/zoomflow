import type { Board } from '@zoomflow/core';
import type { AiProposal, setupAiAssistant } from './ai-assistant';
import { aiFailure } from './ai-errors';
import { breadcrumb, describeFocus, focusKind, focusTitle, starterQuestions, type AskTarget, type FocusOptions } from './ai-focus';
import { renderMarkdown } from './ai-markdown';
import { aiThreads, contextTurns, type ThreadTurn } from './ai-threads';
import type { PaneScope } from './pane-scope';

type Assistant = ReturnType<typeof setupAiAssistant>;

export type ShapeAiHost = {
  assistant: () => Assistant | undefined;
  boards: () => ReadonlyMap<string, Board>;
  /** Board display names, as the breadcrumbs show them. */
  names: () => ReadonlyMap<string, string> | undefined;
  /** The document's key, so threads stay with their document. */
  document: () => string | undefined;
  /** Linked project files, in a folder project. */
  files: () => Pick<FocusOptions, 'files' | 'resolveFile'> | undefined;
  /** The element the target is drawn as on the board on view, if it is on view. */
  element: (target: AskTarget) => Element | undefined;
  /** Why a note cannot be pinned on the target, or undefined when it can. */
  pinBlocked: (target: AskTarget) => string | undefined;
  /** Write `note` as the target's tooltip; returns an error message when it could not. */
  pin: (target: AskTarget, note: string) => string | undefined;
  /** The target's current tooltip, if any. */
  tooltip: (target: AskTarget) => string | undefined;
  status: (message: string, kind?: 'info' | 'error') => void;
};

/** A note fits in a tooltip: plain text on one line, without Markdown punctuation. */
export function noteText(answer: string, limit = 400) {
  const text = answer.replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/\*\*|__|^#+\s*|^\s*[-*+]\s+|^>\s?/gm, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}

const NARROW = '(max-width: 640px)';
const SIZE_KEY = 'zoomflow.ai-ask-size.v1';
/** Smallest size the card can be dragged to; the window caps the largest. */
export const MIN_SIZE = { width: 300, height: 220 };

export type CardSize = { width?: number; height?: number };

/** Keep a dragged size within the minimum and the window, dropping values that are not sizes. */
export function clampSize(size: CardSize, viewport: { width: number; height: number }): CardSize {
  const fit = (value: number | undefined, min: number, max: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.max(min, Math.min(max, value))) : undefined;
  return {
    width: fit(size.width, MIN_SIZE.width, Math.max(MIN_SIZE.width, viewport.width - 16)),
    height: fit(size.height, MIN_SIZE.height, Math.max(MIN_SIZE.height, viewport.height - 16)),
  };
}

/** A card beside a shape or connection where the reader asks the AI about it, with the whole diagram as context. */
export function setupShapeAi(scope: PaneScope, stage: HTMLElement, host: ShapeAiHost) {
  const threads = aiThreads();
  const card = document.createElement('section');
  card.className = 'ai-ask';
  card.id = scope.id('ai-ask');
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-labelledby', scope.id('ai-ask-title'));
  card.hidden = true;
  card.innerHTML = `<div class="ai-ask-header" title="Drag to move · double-click to put it back beside the shape">
      <div><h3 class="ai-ask-title"></h3><p class="ai-ask-where"></p></div>
      <button type="button" class="ai-ask-close button-quiet" aria-label="Close">×</button>
    </div>
    <div class="ai-ask-thread"></div>
    <div class="ai-ask-starters" role="group" aria-label="Suggested questions"></div>
    <p class="ai-ask-status" role="status"></p>
    <form class="ai-ask-form">
      <textarea class="ai-ask-prompt" rows="2" maxlength="8000"></textarea>
      <div class="ai-ask-actions">
        <span class="ai-ask-elapsed" aria-live="off"></span>
        <button type="button" class="ai-ask-cancel" hidden>Cancel</button>
        <button type="submit" class="ai-ask-send button-primary">Ask</button>
      </div>
    </form>
    <div class="ai-ask-footer">
      <button type="button" class="ai-ask-clear button-quiet">Clear thread</button>
      <button type="button" class="ai-ask-handoff button-quiet">Open in AI panel</button>
    </div>
    <button type="button" class="ai-ask-resize" aria-label="Resize card: arrow keys change its size, Home resets it" title="Drag to resize · double-click to reset"></button>`;
  const q = <T extends HTMLElement>(selector: string) => card.querySelector<T>(selector)!;
  const title = q<HTMLHeadingElement>('.ai-ask-title');
  title.id = scope.id('ai-ask-title');
  const where = q('.ai-ask-where');
  const thread = q('.ai-ask-thread');
  const starters = q('.ai-ask-starters');
  const status = q('.ai-ask-status');
  const form = q<HTMLFormElement>('.ai-ask-form');
  const prompt = q<HTMLTextAreaElement>('.ai-ask-prompt');
  prompt.setAttribute('aria-label', 'Question');
  const send = q<HTMLButtonElement>('.ai-ask-send');
  const cancel = q<HTMLButtonElement>('.ai-ask-cancel');
  const elapsed = q('.ai-ask-elapsed');
  const clear = q<HTMLButtonElement>('.ai-ask-clear');
  const handoff = q<HTMLButtonElement>('.ai-ask-handoff');
  const grip = q<HTMLButtonElement>('.ai-ask-resize');
  scope.root.append(card);

  let target: AskTarget | undefined;
  let documentKey: string | undefined;
  let returnFocus: HTMLElement | SVGElement | undefined;
  let active: AbortController | undefined;
  let ready = false;
  /** Proposed changes by turn time; they live only as long as the visit, since the diagram moves on. */
  const proposals = new Map<number, AiProposal>();

  const label = () => target ? focusTitle(target, host.boards()) : '';
  function setStatus(message: string, kind: 'info' | 'error' | 'pending' = 'info') {
    status.textContent = message;
    status.dataset.kind = kind;
    status.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  }
  function updateControls() {
    const busy = Boolean(active);
    send.hidden = busy;
    cancel.hidden = !busy;
    send.disabled = !ready;
    // Typing can start while availability is checked; only sending waits for it.
    prompt.disabled = busy;
    for (const chip of starters.querySelectorAll('button')) chip.disabled = !ready || busy;
    clear.disabled = busy;
  }

  /** Where the reader dragged the card to. A moved card stays put while the diagram pans and zooms under it. */
  let moved: { left: number; top: number } | undefined;

  function place() {
    if (card.hidden || !target) return;
    if (matchMedia(NARROW).matches) { card.style.left = ''; card.style.top = ''; return; }
    if (moved) {
      const { width, height } = card.getBoundingClientRect();
      card.dataset.grow = 'right';
      card.style.left = `${Math.max(8, Math.min(moved.left, innerWidth - width - 8))}px`;
      card.style.top = `${Math.max(8, Math.min(moved.top, innerHeight - height - 8))}px`;
      return;
    }
    const anchor = host.element(target);
    if (!anchor) return;
    const box = anchor.getBoundingClientRect();
    const { width, height } = card.getBoundingClientRect();
    const gap = 12;
    // Beside the shape, so it stays visible: right if it fits, else left, else below.
    let left = box.right + gap;
    if (left + width > innerWidth - 8) left = box.left - gap - width;
    let top = box.top;
    let grow: 'left' | 'right' = left < box.left ? 'left' : 'right';
    if (left < 8) { left = box.left; top = box.bottom + gap; grow = 'right'; }
    // The resize grip goes on the corner away from the shape, which is the side the card grows toward.
    card.dataset.grow = grow;
    card.style.left = `${Math.max(8, Math.min(left, innerWidth - width - 8))}px`;
    card.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`;
  }

  function turnActions(turn: ThreadTurn, latest: boolean) {
    const actions = document.createElement('div');
    actions.className = 'ai-turn-actions';
    const current = target!;
    const proposal = proposals.get(turn.at);
    if (proposal?.source) {
      const apply = document.createElement('button');
      apply.type = 'button';
      apply.className = 'ai-turn-apply';
      apply.textContent = 'Apply change';
      const blocked = host.assistant()?.blocked(proposal);
      if (blocked) { apply.disabled = true; apply.title = blocked; }
      apply.addEventListener('click', async () => {
        apply.disabled = true;
        try {
          const summary = await host.assistant()!.applyProposal(proposal);
          proposals.delete(turn.at);
          setStatus(`Diagram updated: ${summary}. Undo with ⌘Z / Ctrl+Z or Undo AI change.`);
          render();
          // The button is gone; keep focus in the card for a follow-up.
          prompt.focus({ preventScroll: true });
        } catch (error) {
          setStatus(aiFailure(error).message, 'error');
          apply.disabled = false;
        }
      });
      actions.append(apply);
    } else if (turn.proposed) {
      const note = document.createElement('span');
      note.className = 'ai-turn-note';
      note.textContent = 'Suggested a change; ask again to apply it.';
      actions.append(note);
    }
    if (latest && turn.answer.trim()) {
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = 'ai-turn-pin';
      pin.textContent = 'Pin as note';
      const blocked = host.pinBlocked(current);
      if (blocked) { pin.disabled = true; pin.title = blocked; }
      let confirming = false;
      pin.addEventListener('click', () => {
        if (!confirming && host.tooltip(current)?.trim()) {
          confirming = true;
          pin.textContent = 'Replace existing note?';
          return;
        }
        const error = host.pin(current, noteText(turn.answer));
        if (error) { setStatus(error, 'error'); return; }
        pin.disabled = true;
        pin.textContent = 'Pinned';
        setStatus('Pinned as the shape’s note. It shows on hover, also in exported HTML. Undo with ⌘Z / Ctrl+Z.');
      });
      actions.append(pin);
    }
    return actions.childElementCount ? actions : undefined;
  }

  function render() {
    if (!target || !documentKey) return;
    const turns = threads.read(documentKey, target);
    thread.replaceChildren(...turns.map((turn, index) => {
      const item = document.createElement('article');
      item.className = 'ai-turn';
      const question = document.createElement('p');
      question.className = 'ai-turn-question';
      question.textContent = turn.question;
      const answer = document.createElement('div');
      answer.className = 'ai-turn-answer';
      answer.append(renderMarkdown(turn.answer || 'Done.'));
      item.append(question, answer);
      const actions = turnActions(turn, index === turns.length - 1);
      if (actions) item.append(actions);
      return item;
    }));
    thread.hidden = !turns.length;
    clear.hidden = !turns.length;
    thread.scrollTop = thread.scrollHeight;
  }

  function renderStarters(kind: ReturnType<typeof focusKind>) {
    starters.replaceChildren(...starterQuestions(kind ?? 'shape').map(text => {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'ai-ask-chip';
      chip.textContent = text;
      chip.addEventListener('click', () => void ask(text));
      return chip;
    }));
  }

  async function checkReady() {
    const assistant = host.assistant();
    ready = false;
    updateControls();
    if (!assistant) { setStatus('AI is not available for this pane.', 'error'); return; }
    setStatus('Checking local AI availability…', 'pending');
    const result = await assistant.availability();
    if (card.hidden) return;
    ready = result.available;
    if (ready) setStatus(''); else setStatus(result.message || 'AI is unavailable.', result.unsupported ? 'info' : 'error');
    updateControls();
  }

  async function ask(question: string) {
    const assistant = host.assistant();
    const current = target;
    const key = documentKey;
    if (!assistant || !current || !key || !ready || active) return;
    const boards = host.boards();
    const focus = describeFocus(current, boards, { names: host.names(), ...host.files() });
    if (!focus) { setStatus('This element is no longer on the diagram. Close and pick it again.', 'error'); return; }
    const controller = active = new AbortController();
    const history = contextTurns(threads.read(key, current));
    updateControls();
    cancel.focus({ preventScroll: true });
    const started = Date.now();
    const timer = setInterval(() => { elapsed.textContent = `${Math.floor((Date.now() - started) / 1000)}s`; }, 1000);
    elapsed.textContent = '0s';
    setStatus(`Asking ${assistant.providerName()} about “${label()}”…`, 'pending');
    try {
      const proposal = await assistant.ask(question, { focus, thread: history }, controller.signal);
      const turn: ThreadTurn = { question, answer: proposal.reply, proposed: proposal.source !== null, at: Date.now() };
      threads.append(key, current, turn);
      if (proposal.source !== null) proposals.set(turn.at, proposal);
      prompt.value = '';
      if (target === current && documentKey === key) {
        render();
        setStatus(proposal.source !== null ? 'The answer suggests a change. Review it, then choose Apply change.' : '');
      }
      host.status(`AI answered about “${focusTitle(current, boards)}”.`);
    } catch (error) {
      if (controller.signal.aborted) setStatus('Question canceled. Your diagram is unchanged.');
      else setStatus(aiFailure(error).message, 'error');
    } finally {
      clearInterval(timer);
      elapsed.textContent = '';
      active = undefined;
      updateControls();
      if (!card.hidden && !prompt.disabled && (document.activeElement === cancel || document.activeElement === document.body)) prompt.focus({ preventScroll: true });
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const question = prompt.value.trim();
    if (question) void ask(question);
  });
  prompt.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  cancel.addEventListener('click', () => active?.abort());
  clear.addEventListener('click', () => {
    if (!target || !documentKey) return;
    threads.clear(documentKey, target);
    proposals.clear();
    render();
    setStatus('Thread cleared.');
    prompt.focus();
  });
  handoff.addEventListener('click', () => {
    const assistant = host.assistant();
    if (!assistant || !target) return;
    const kind = target.kind === 'connection' ? 'connection' : 'shape';
    const text = prompt.value.trim() || 'Explain this';
    assistant.handOff(`About the ${kind} “${label()}” (id: ${target.id}, board: ${target.board}): ${text}`);
    close(false);
  });
  q('.ai-ask-close').addEventListener('click', () => close());
  card.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (active) active.abort(); else close();
  });
  // The board on view moves under the card as the reader pans and zooms; the card follows its shape.
  stage.addEventListener('zf-viewportchange', place, { capture: true });
  addEventListener('resize', place);
  // The reader can drag the card bigger to read long answers; the size is remembered for every card.
  let size: CardSize = {};
  function applySize(next: CardSize) {
    size = clampSize(next, { width: innerWidth, height: innerHeight });
    for (const [property, value] of [['--ai-ask-width', size.width], ['--ai-ask-height', size.height]] as const) {
      if (value === undefined) card.style.removeProperty(property); else card.style.setProperty(property, `${value}px`);
    }
  }
  function saveSize() {
    try {
      if (size.width === undefined && size.height === undefined) localStorage.removeItem(SIZE_KEY);
      else localStorage.setItem(SIZE_KEY, JSON.stringify(size));
    } catch { /* Resizing works without storage. */ }
  }
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SIZE_KEY) ?? 'null');
    if (saved && typeof saved === 'object') applySize(saved as CardSize);
  } catch { /* Start from the default size. */ }
  function resetSize() { applySize({}); saveSize(); }
  let drag: { pointer: number; x: number; y: number; width: number; height: number; moved?: boolean } | undefined;
  grip.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    const box = card.getBoundingClientRect();
    drag = { pointer: event.pointerId, x: event.clientX, y: event.clientY, width: box.width, height: box.height };
    grip.setPointerCapture(event.pointerId);
  });
  grip.addEventListener('pointermove', event => {
    if (drag?.pointer !== event.pointerId) return;
    const dx = (event.clientX - drag.x) * (card.dataset.grow === 'left' ? -1 : 1);
    drag.moved = true;
    applySize({ width: drag.width + dx, height: drag.height + event.clientY - drag.y });
  });
  function finishDrag() {
    if (!drag) return;
    const { pointer, moved } = drag;
    drag = undefined;
    if (grip.hasPointerCapture(pointer)) grip.releasePointerCapture(pointer);
    if (moved) saveSize();
  }
  grip.addEventListener('pointerup', finishDrag);
  grip.addEventListener('pointercancel', finishDrag);
  grip.addEventListener('lostpointercapture', finishDrag);
  grip.addEventListener('dblclick', resetSize);
  grip.addEventListener('keydown', event => {
    const step = event.shiftKey ? 80 : 20;
    const box = card.getBoundingClientRect();
    // Arrows move the grip's corner: toward the outside makes the card bigger.
    const outward = card.dataset.grow === 'left' ? -1 : 1;
    const change: Record<string, CardSize> = {
      ArrowRight: { width: box.width + step * outward },
      ArrowLeft: { width: box.width - step * outward },
      ArrowDown: { height: box.height + step },
      ArrowUp: { height: box.height - step },
    };
    if (event.key === 'Home') { event.preventDefault(); resetSize(); return; }
    const next = change[event.key];
    if (!next) return;
    event.preventDefault();
    applySize({ ...size, ...next });
    saveSize();
  });

  // Drag the header to move the card off something it covers.
  const header = q('.ai-ask-header');
  let move: { pointer: number; x: number; y: number; left: number; top: number } | undefined;
  header.addEventListener('pointerdown', event => {
    if (event.button !== 0 || move || matchMedia(NARROW).matches || (event.target as Element).closest('button')) return;
    event.preventDefault();
    const box = card.getBoundingClientRect();
    move = { pointer: event.pointerId, x: event.clientX, y: event.clientY, left: box.left, top: box.top };
    header.setPointerCapture(event.pointerId);
  });
  header.addEventListener('pointermove', event => {
    if (move?.pointer !== event.pointerId) return;
    moved = { left: move.left + event.clientX - move.x, top: move.top + event.clientY - move.y };
    card.dataset.moved = '';
    place();
  });
  function finishMove() {
    if (!move) return;
    const { pointer } = move;
    move = undefined;
    if (header.hasPointerCapture(pointer)) header.releasePointerCapture(pointer);
    // A moved card stays inside the window, and is remembered there rather than where the pointer went.
    if (moved) { const box = card.getBoundingClientRect(); moved = { left: box.left, top: box.top }; }
  }
  header.addEventListener('pointerup', finishMove);
  header.addEventListener('pointercancel', finishMove);
  header.addEventListener('lostpointercapture', finishMove);
  function unmove() { moved = undefined; delete card.dataset.moved; place(); }
  header.addEventListener('dblclick', event => { if (!(event.target as Element).closest('button')) unmove(); });

  // Answers make the card taller; keep it on screen as it grows.
  const resize = new ResizeObserver(() => place());
  resize.observe(card);

  function close(restore = true) {
    if (card.hidden) return;
    finishDrag();
    finishMove();
    // The next card opens beside its own shape.
    moved = undefined;
    delete card.dataset.moved;
    active?.abort();
    card.hidden = true;
    scope.root.removeAttribute('data-asking');
    proposals.clear();
    target = undefined;
    if (restore && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = undefined;
  }

  return {
    /** Open the card for `next`, restoring its thread; `focusFrom` gets focus back on close. */
    open(next: AskTarget, focusFrom?: HTMLElement | SVGElement, draft?: string) {
      const boards = host.boards();
      const kind = focusKind(next, boards);
      const key = host.document();
      if (!kind || !key) { host.status('Wait for the preview to update, then ask again.', 'error'); return; }
      if (active && (target?.id !== next.id || target.board !== next.board)) active.abort();
      const same = target && target.id === next.id && target.board === next.board && target.kind === next.kind;
      if (!same) proposals.clear();
      target = next;
      documentKey = key;
      returnFocus = focusFrom ?? returnFocus;
      title.textContent = `Ask about “${focusTitle(next, boards)}”`;
      where.textContent = `${kind === 'connection' ? 'Connection' : kind === 'container' ? 'Container' : 'Shape'} · ${breadcrumb(next.board, boards, host.names()).join(' › ')}`;
      prompt.placeholder = `Ask about ${focusTitle(next, boards)}… (Enter to send)`;
      renderStarters(kind);
      render();
      card.hidden = false;
      scope.root.setAttribute('data-asking', '');
      if (draft !== undefined) prompt.value = draft;
      place();
      prompt.focus({ preventScroll: true });
      void checkReady();
    },
    close,
    /** The pane shows another document: threads belong to the previous one. */
    documentSwitched() { close(false); },
    isOpen: () => !card.hidden,
    dispose() { close(false); removeEventListener('resize', place); resize.disconnect(); card.remove(); },
  };
}
