import type { Board } from '@zoomflow/core';
import { connectionArrow, type AskTarget } from './ai-focus';
import type { MasteryLevel } from './quiz-mastery';

export type QuizKind = 'label' | 'next' | 'choice' | 'explain';
/** A question as the AI wrote it, before it is checked against the diagram. */
export type RawQuizItem = { type: QuizKind; target: string; question: string; options: string[]; branch: string | null; explanation: string };
/** A choice the learner can pick: a shape on the board, shown by its label. */
export type QuizOption = { id: string; label: string };
/** A question checked against the diagram. `answer` is what the app grades against, never what the AI said. */
export type QuizItem = {
  kind: QuizKind;
  board: string;
  target: AskTarget;
  question: string;
  explanation: string;
  /** label: the shape's label. next/choice: the correct option ids. explain: unused. */
  answer: { label?: string; ids?: string[] };
  options?: QuizOption[];
  branch?: string;
  /** Set when a missed item comes back later in the session. */
  retry?: boolean;
};

type Shape = Board['diagram']['shapes'][number];
const shapeLabel = (shape: Shape) => ('label' in shape && shape.label?.trim()) || shape.id;
const quoteText = (text: string) => JSON.stringify(text);

/** Lower case, without accents or punctuation, with single spaces: what typed answers are compared on. */
export function normalizeAnswer(text: string) {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function distance(a: string, b: string) {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const saved = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = saved;
    }
  }
  return row[b.length]!;
}

/** Whether a typed label matches, ignoring case, accents, punctuation and a typo or two in longer labels. */
export function labelMatches(input: string, label: string) {
  const typed = normalizeAnswer(input);
  const expected = normalizeAnswer(label);
  if (!typed || !expected) return false;
  if (typed === expected) return true;
  const allowed = expected.length <= 4 ? 0 : expected.length <= 8 ? 1 : 2;
  return distance(typed, expected) <= allowed;
}

const labelledShapes = (board: Board) => board.diagram.shapes.filter(shape => shapeLabel(shape) !== '');

/** Each non-loop arrow leaving a shape, with its destination in the direction of travel. */
export function nextSteps(board: Board, from: string) {
  const steps: { edge: Board['diagram']['connections'][number]; to: string }[] = [];
  for (const edge of board.diagram.connections) {
    if (edge.src === edge.dst) continue;
    if (edge.src === from && edge.dstArrow !== 'none') steps.push({ edge, to: edge.dst });
    if (edge.dst === from && edge.srcArrow !== 'none') steps.push({ edge, to: edge.src });
  }
  return steps;
}

const matchesBranch = (label: string | undefined, branch: string | undefined) =>
  !branch || normalizeAnswer(label ?? '') === normalizeAnswer(branch);

/** A saved next-step question may have been keyed before the quiz followed D2 arrowheads. */
export function nextQuestionStillFits(item: QuizItem, board: Board) {
  const outgoing = nextSteps(board, item.target.id);
  const correct = new Set(outgoing.filter(({ edge }) => matchesBranch(edge.label, item.branch)).map(step => step.to));
  const saved = item.answer.ids ?? [];
  return correct.size > 0 && correct.size === saved.length && saved.every(id => correct.has(id))
    && !item.options?.some(option => !correct.has(option.id) && outgoing.some(step => step.to === option.id));
}

/** Wrong options: the AI's picks that are real, different shapes with a different label, topped up from the board. */
function distractors(board: Board, suggested: string[], exclude: Set<string>, correctLabels: Set<string>, count = 3): QuizOption[] {
  const byId = new Map(board.diagram.shapes.map(shape => [shape.id, shape]));
  const chosen: QuizOption[] = [];
  const seen = new Set(correctLabels);
  const consider = (id: string) => {
    const shape = byId.get(id);
    if (!shape || exclude.has(id) || chosen.length >= count) return;
    const label = shapeLabel(shape);
    const key = normalizeAnswer(label);
    if (seen.has(key)) return;
    seen.add(key);
    chosen.push({ id, label });
  };
  for (const id of suggested) consider(id);
  for (const shape of board.diagram.shapes) if (chosen.length < Math.min(2, count)) consider(shape.id);
  return chosen;
}

/** Shuffle with an injectable random source, for tests. */
export function shuffle<T>(items: T[], random: () => number = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/** Check the AI's questions against the board, keeping only ones the diagram can answer, and work out each answer
 * from the diagram. Items that name missing shapes or cannot have a wrong option are dropped. */
export function acceptItems(raw: readonly RawQuizItem[], board: Board, random: () => number = Math.random): QuizItem[] {
  const shapes = new Map(board.diagram.shapes.map(shape => [shape.id, shape]));
  const accepted: QuizItem[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const question = item.question.trim();
    if (!question) continue;
    const explanation = item.explanation.trim();
    const key = `${item.type}:${item.target}:${item.branch ?? ''}`;
    if (seen.has(key)) continue;
    const shape = shapes.get(item.target);
    const base = { kind: item.type, board: board.id, question, explanation };
    if (item.type === 'explain') {
      const edge = board.diagram.connections.find(connection => connection.id === item.target);
      if (!shape && !edge) continue;
      accepted.push({ ...base, target: { kind: edge && !shape ? 'connection' : 'shape', board: board.id, id: item.target }, answer: {} });
    } else if (!shape) continue;
    else if (item.type === 'label') {
      const label = shapeLabel(shape);
      // The clue must not give the label away.
      if (!normalizeAnswer(label) || normalizeAnswer(question).includes(normalizeAnswer(label))) continue;
      accepted.push({ ...base, target: { kind: 'shape', board: board.id, id: shape.id }, answer: { label } });
    } else if (item.type === 'next') {
      const outgoing = nextSteps(board, shape.id).filter(step => shapes.has(step.to));
      const branch = item.branch?.trim();
      const matching = outgoing.filter(({ edge }) => matchesBranch(edge.label, branch));
      if (!matching.length) continue;
      const ids = [...new Set(matching.map(step => step.to))];
      const correct = { id: ids[0]!, label: shapeLabel(shapes.get(ids[0]!)!) };
      // Every step that can come next is right, but only one is offered, so none of the others can be a wrong option.
      const exclude = new Set([shape.id, ...outgoing.map(step => step.to)]);
      const wrong = distractors(board, item.options, exclude, new Set(ids.map(id => normalizeAnswer(shapeLabel(shapes.get(id)!)))));
      if (!wrong.length) continue;
      accepted.push({ ...base, target: { kind: 'shape', board: board.id, id: shape.id }, answer: { ids }, options: shuffle([correct, ...wrong], random),
        ...branch && { branch: matching[0]!.edge.label!.trim() } });
    } else {
      const label = shapeLabel(shape);
      if (normalizeAnswer(question).includes(normalizeAnswer(label)) && normalizeAnswer(label).length > 2) continue;
      const wrong = distractors(board, item.options, new Set([shape.id]), new Set([normalizeAnswer(label)]));
      if (!wrong.length) continue;
      accepted.push({ ...base, target: { kind: 'shape', board: board.id, id: shape.id }, answer: { ids: [shape.id] },
        options: shuffle([{ id: shape.id, label }, ...wrong], random) });
    }
    seen.add(key);
  }
  // Hidden labels come first, while the board is blank; it fills back in before the other questions.
  return [...accepted.filter(item => item.kind === 'label'), ...accepted.filter(item => item.kind !== 'label')];
}

/** Grade an answer the diagram can check. Explain answers are graded by the AI instead. */
export function gradeLocally(item: QuizItem, answer: string): boolean {
  if (item.kind === 'label') return labelMatches(answer, item.answer.label ?? '');
  if (item.kind === 'next' || item.kind === 'choice') return item.answer.ids?.includes(answer) ?? false;
  throw new Error('Explain answers are graded by the AI.');
}

/** The right answer, as the reveal shows it. */
export function answerText(item: QuizItem, boards: ReadonlyMap<string, Board>): string {
  if (item.kind === 'label') return item.answer.label ?? '';
  const board = boards.get(item.board);
  const label = (id: string) => {
    const shape = board?.diagram.shapes.find(entry => entry.id === id);
    return shape ? shapeLabel(shape) : id;
  };
  return (item.answer.ids ?? []).map(label).join(' or ');
}

/** Boards in the order a session visits them: each board, then the boards it opens, depth first, from the root or
 * from `start`. Boards with fewer than two shapes are left out. Boards keep the order the compiler listed them in among their siblings. */
export function boardOrder(boards: ReadonlyMap<string, Board>, start?: string): string[] {
  const children = new Map<string | undefined, Board[]>();
  for (const board of boards.values()) {
    const list = children.get(board.parent) ?? [];
    list.push(board);
    children.set(board.parent, list);
  }
  const order: string[] = [];
  const visit = (board: Board) => {
    if (order.includes(board.id)) return;
    if (board.diagram.shapes.length >= 2) order.push(board.id);
    for (const child of children.get(board.id) ?? []) visit(child);
  };
  const from = start !== undefined ? boards.get(start) : undefined;
  // Starting from a board quizzes it and the boards it opens, below it.
  for (const root of from ? [from] : children.get(undefined) ?? []) visit(root);
  return order;
}

/** How many questions a board gets: about one per three shapes, three to six, and one quick check when every shape
 * on it is known. Returns 0 to skip a board whose shapes are all known and were checked recently. */
export function questionBudget(board: Board, levels: ReadonlyMap<string, MasteryLevel>, recentlyChecked = false) {
  const shapes = labelledShapes(board);
  const known = shapes.filter(shape => levels.get(shape.id) === 'known').length;
  if (shapes.length && known === shapes.length) return recentlyChecked ? 0 : 1;
  return Math.max(3, Math.min(6, Math.round(shapes.length / 3) + 2));
}

/** Shapes to quiz first: missed ones, then unseen, then the rest. */
export function priorities(board: Board, levels: ReadonlyMap<string, MasteryLevel>): string[] {
  const rank: Record<MasteryLevel, number> = { shaky: 0, unseen: 1, known: 2 };
  return labelledShapes(board).map((shape, index) => ({ id: shape.id, index, rank: rank[levels.get(shape.id) ?? 'unseen'] }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index).map(entry => entry.id);
}

/** The board as the AI sees it when writing questions: every shape and connection with its id. */
export function describeQuizBoard(board: Board, trail: string[], levels: ReadonlyMap<string, MasteryLevel>): string {
  const labels = new Map(board.diagram.shapes.map(shape => [shape.id, shapeLabel(shape)]));
  const shapeLines = board.diagram.shapes.map(shape => {
    const level = levels.get(shape.id) ?? 'unseen';
    const out = nextSteps(board, shape.id).length;
    return `  - ${quoteText(labels.get(shape.id)!)} (id: ${shape.id}${shape.type ? `, shape: ${shape.type}` : ''}, outgoing: ${out}, learner: ${level})${shape.tooltip?.trim() ? ` note: ${quoteText(shape.tooltip.trim())}` : ''}`;
  });
  const edgeLines = board.diagram.connections.map(edge => `  - ${quoteText(labels.get(edge.src) ?? edge.src)} ${connectionArrow(edge)} ${quoteText(labels.get(edge.dst) ?? edge.dst)} (id: ${edge.id}${edge.label?.trim() ? `, label: ${quoteText(edge.label.trim())}` : ''})`);
  return [`Board path (breadcrumb): ${trail.join(' › ')}`, `Board id: ${board.id}`,
    `Shapes:\n${shapeLines.join('\n') || '  (none)'}`, `Connections:\n${edgeLines.join('\n') || '  (none)'}`].join('\n');
}

/** Which formats a board can take: next-step questions need a connection, choices need two labels. */
export const QUIZ_KINDS: readonly QuizKind[] = ['label', 'next', 'choice', 'explain'];

/** Which formats a board can take, of the ones chosen: next-step questions need a connection, choices need two labels. */
export function boardFormats(board: Board, chosen: readonly QuizKind[] = QUIZ_KINDS): QuizKind[] {
  const formats: QuizKind[] = ['label'];
  if (board.diagram.connections.some(edge => edge.src !== edge.dst && connectionArrow(edge) !== '--')) formats.push('next');
  if (labelledShapes(board).length >= 2) formats.push('choice');
  formats.push('explain');
  return formats.filter(kind => chosen.includes(kind));
}

/** A quiz focus as typed: one line, trimmed, within the length the setup allows. */
export const MAX_FOCUS_TEXT = 500;
export const focusText = (text: string | undefined) => (text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_FOCUS_TEXT);

const FORMAT_NAMES: Record<QuizKind, string> = { label: 'hidden label', next: 'what comes next', choice: 'multiple choice', explain: 'explain in your own words' };

/** The request text for one board's questions. */
export function quizPrompt(count: number, formats: QuizKind[], first: string[], focus = ''): string {
  const only = formats.length === 1 ? `Use only the "${formats[0]}" format (${FORMAT_NAMES[formats[0]!]}).`
    : `Formats to mix: ${formats.map(kind => `"${kind}" (${FORMAT_NAMES[kind]})`).join(', ')}.${formats.includes('explain') ? ' Use at most one "explain" question.' : ''}`;
  const topic = focusText(focus);
  const aim = topic ? ` The learner wants to practise this, so every question must be about it: ${JSON.stringify(topic)}. `
    + 'Choose the shapes, paths and branches that matter for it, even when they are not priorities. If nothing on this board relates to it, return an empty "items" array.' : '';
  return `Write ${count} question${count === 1 ? '' : 's'} for this board. ${only} Ask about different shapes.${aim} `
    + `Priorities, most important first: ${first.slice(0, 12).join(', ') || 'any'}.`;
}
