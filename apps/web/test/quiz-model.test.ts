import { expect, it } from 'vitest';
import { indexBoards } from '@zoomflow/core';
import { acceptItems, answerText, boardFormats, boardOrder, describeQuizBoard, focusText, gradeLocally, labelMatches, MAX_FOCUS_TEXT, nextQuestionStillFits, normalizeAnswer,
  priorities, questionBudget, quizPrompt, type RawQuizItem } from '../src/quiz-model';
import { compile } from './board-model-helpers';

const source = `cart: Cart
check: Is the card valid? {shape: diamond}
pay: Charge card
fail: Show error
ship: Shipping
cart -> check: checkout
check -> pay: Yes
check -> fail: No
pay -> ship
pay.link: layers.pay
layers: {
  pay: {
    auth: Authorize
    capture: Capture
    auth -> capture
  }
  empty: {
    lone: Lonely
  }
}
`;

async function boards() {
  return indexBoards((await compile(source)).diagram);
}
const raw = (item: Partial<RawQuizItem>): RawQuizItem => ({ type: 'label', target: 'cart', question: 'Where shopping starts?', options: [], branch: null, explanation: 'Because.', ...item });
const first = () => 0;

it('matches typed labels without case, accents, punctuation or a small typo', () => {
  expect(normalizeAnswer('  Crème-Brûlée! ')).toBe('creme brulee');
  expect(labelMatches('charge CARD', 'Charge card')).toBe(true);
  expect(labelMatches('charge crad', 'Charge card')).toBe(true);
  expect(labelMatches('cart', 'Cart')).toBe(true);
  expect(labelMatches('cat', 'Cart')).toBe(false);
  expect(labelMatches('refund', 'Charge card')).toBe(false);
  expect(labelMatches('', 'Cart')).toBe(false);
});

it('keeps only questions the diagram can answer and works out their answers itself', async () => {
  const all = await boards();
  const root = all.get('root')!;
  const items = acceptItems([
    raw({ type: 'choice', target: 'pay', question: 'Which step takes the money?', options: ['ship', 'nope', 'pay'] }),
    raw({}),
    raw({ target: 'ghost' }),
    raw({ target: 'cart', question: 'Name the Cart step' }),
    raw({ type: 'next', target: 'check', branch: 'no', options: ['pay', 'ship'] }),
    raw({ type: 'next', target: 'ship', options: ['cart'] }),
    raw({ type: 'explain', target: root.diagram.connections[0]!.id, question: 'What does checkout carry?' }),
    raw({}),
  ], root, first);
  // Hidden labels first, duplicates and made-up or give-away items dropped.
  expect(items.map(item => item.kind)).toEqual(['label', 'choice', 'next', 'explain']);
  expect(items[0]!.answer.label).toBe('Cart');
  const choice = items[1]!;
  expect(choice.answer.ids).toEqual(['pay']);
  // The AI offered one real wrong option; the board tops it up to two.
  expect(choice.options!.map(option => option.id).sort()).toEqual(['cart', 'pay', 'ship']);
  const next = items[2]!;
  expect(next.branch).toBe('No');
  expect(next.answer.ids).toEqual(['fail']);
  // The Yes branch's step is also next after the check, so it is never offered as a wrong answer.
  expect(next.options!.map(option => option.id)).not.toContain('pay');
  expect(next.options!.map(option => option.id)).toContain('fail');
  expect(items[3]!.target.kind).toBe('connection');

  expect(gradeLocally(items[0]!, 'cart')).toBe(true);
  expect(gradeLocally(choice, 'ship')).toBe(false);
  expect(gradeLocally(next, 'fail')).toBe(true);
  expect(answerText(next, all)).toBe('Show error');
  expect(() => gradeLocally(items[3]!, 'anything')).toThrow();
});

it('drops a next question about a branch that is not there', async () => {
  const root = (await boards()).get('root')!;
  expect(acceptItems([raw({ type: 'next', target: 'check', branch: 'Maybe' })], root)).toEqual([]);
});

it('grades the traffic light cycle in the direction of its arrowheads', async () => {
  const root = indexBoards((await compile('Amber <- Green\nRed <- Amber\nGreen <- Red')).diagram).get('root')!;
  for (const [target, next, previous] of [['Green', 'Amber', 'Red'], ['Amber', 'Red', 'Green'], ['Red', 'Green', 'Amber']] as const) {
    const item = acceptItems([raw({ type: 'next', target })], root)[0]!;
    expect(item.options!.map(option => option.id)).toContain(next);
    expect(gradeLocally(item, next)).toBe(true);
    expect(gradeLocally(item, previous)).toBe(false);
    expect(nextQuestionStillFits(item, root)).toBe(true);
    expect(nextQuestionStillFits({ ...item, answer: { ids: [previous] } }, root)).toBe(false);
  }
  expect(describeQuizBoard(root, [], new Map())).toContain('"Amber" <- "Green"');
});

it('follows either arrowhead on a two-way branch and ignores undirected connections', async () => {
  const root = indexBoards((await compile('Hub <-> Peer: Both\nEnd <- Hub: Go\nHub -- Other')).diagram).get('root')!;
  const [go, back] = acceptItems([raw({ type: 'next', target: 'Hub', branch: 'Go', options: ['Peer', 'Other'] }),
    raw({ type: 'next', target: 'Peer', branch: 'Both' })], root);
  expect(go?.answer.ids).toEqual(['End']);
  expect(go?.options?.map(option => option.id).sort()).toEqual(['End', 'Other']);
  expect(back?.answer.ids).toEqual(['Hub']);
  const description = describeQuizBoard(root, [], new Map());
  expect(description).toContain('"Hub" (id: Hub, shape: rectangle, outgoing: 2');
  expect(description).toContain('"Hub" <-> "Peer"');
  expect(description).toContain('"Hub" -- "Other"');
  const undirected = indexBoards((await compile('A -- B\nC')).diagram).get('root')!;
  expect(boardFormats(undirected, ['next'])).toEqual([]);
});

it('visits boards depth first and leaves out boards too small to quiz', async () => {
  expect(boardOrder(await boards())).toEqual(['root', 'root.layers.pay']);
});

it('paces questions by board size and what the learner knows', async () => {
  const root = (await boards()).get('root')!;
  expect(questionBudget(root, new Map())).toBe(4);
  const known = new Map(root.diagram.shapes.map(shape => [shape.id, 'known' as const]));
  expect(questionBudget(root, known)).toBe(1);
  expect(questionBudget(root, known, true)).toBe(0);
  expect(priorities(root, new Map([['ship', 'shaky'], ['cart', 'known']]))).toEqual(['ship', 'check', 'pay', 'fail', 'cart']);
  expect(boardFormats(root)).toEqual(['label', 'next', 'choice', 'explain']);
  expect(quizPrompt(1, ['label'], ['a'])).toContain('Write 1 question for this board');
});

it('describes the board with ids, connection labels and what the learner knows', async () => {
  const root = (await boards()).get('root')!;
  const text = describeQuizBoard(root, ['Order'], new Map([['cart', 'known']]));
  expect(text).toContain('"Cart" (id: cart, shape: rectangle, outgoing: 1, learner: known)');
  expect(text).toContain('"Is the card valid?" -> "Show error"');
  expect(text).toContain('label: "No"');
});

it('starts from a chosen board, keeping only it and the boards below it', async () => {
  const all = await boards();
  expect(boardOrder(all, 'root.layers.pay')).toEqual(['root.layers.pay']);
  // A board too small to quiz still starts from itself, but has nothing to ask.
  expect(boardOrder(all, 'root.layers.empty')).toEqual([]);
  expect(boardOrder(all, 'missing')).toEqual(['root', 'root.layers.pay']);
});

it('narrows formats to the chosen ones and aims questions at a focus', async () => {
  const root = (await boards()).get('root')!;
  expect(boardFormats(root, ['next', 'explain'])).toEqual(['next', 'explain']);
  const lone = (await boards()).get('root.layers.empty')!;
  expect(boardFormats(lone, ['next', 'choice'])).toEqual([]);

  const focused = quizPrompt(3, ['next'], ['cart'], '  what happens\nwhen a card is declined ');
  expect(focused).toContain('Use only the "next" format');
  expect(focused).toContain('every question must be about it: "what happens when a card is declined"');
  expect(focused).toContain('return an empty "items" array');
  const plain = quizPrompt(3, ['label', 'explain'], []);
  expect(plain).toContain('Use at most one "explain" question.');
  expect(plain).not.toContain('practise');
  expect(focusText('x'.repeat(MAX_FOCUS_TEXT + 10))).toHaveLength(MAX_FOCUS_TEXT);
});
