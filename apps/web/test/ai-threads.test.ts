// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import { aiThreads, contextTurns, MAX_TURNS } from '../src/ai-threads';
import { noteText } from '../src/ai-shape-popover';

beforeEach(() => localStorage.clear());
const target = { kind: 'shape' as const, board: 'root', id: 'pay' };

it('keeps a thread per document and target, newest last, within its limit', () => {
  const threads = aiThreads();
  for (let i = 0; i < MAX_TURNS + 2; i++) threads.append('doc', target, { question: `q${i}`, answer: `a${i}`, at: i });
  const turns = threads.read('doc', target);
  expect(turns).toHaveLength(MAX_TURNS);
  expect(turns.at(-1)!.question).toBe(`q${MAX_TURNS + 1}`);
  expect(threads.read('other', target)).toEqual([]);
  expect(threads.read('doc', { ...target, kind: 'connection' })).toEqual([]);
  threads.clear('doc', target);
  expect(threads.read('doc', target)).toEqual([]);
});

it('survives unreadable storage and sends only recent, shortened turns', () => {
  localStorage.setItem('zoomflow.ai-threads.v1', '{not json');
  expect(aiThreads().read('doc', target)).toEqual([]);
  const turns = Array.from({ length: 10 }, (_, i) => ({ question: `q${i}`, answer: 'x'.repeat(5_000), at: i }));
  const context = contextTurns(turns);
  expect(context).toHaveLength(6);
  expect(context[0].question).toBe('q4');
  expect(context[0].answer.length).toBe(4_001);
});

it('turns an answer into a one-line note', () => {
  expect(noteText('## Why\n\n- **Pays** the `order`\n- see [docs](https://x)\n```\ncode\n```')).toBe('Why Pays the order see docs');
  expect(noteText('word '.repeat(200), 20)).toHaveLength(20);
});
