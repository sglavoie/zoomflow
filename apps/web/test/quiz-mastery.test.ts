// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import { levelOf, quizMastery, MAX_DOCUMENTS } from '../src/quiz-mastery';

beforeEach(() => localStorage.clear());
const target = { kind: 'shape' as const, board: 'root', id: 'pay' };

it('counts answers per element and turns two right in a row into known', () => {
  const mastery = quizMastery();
  expect(mastery.levels('doc', 'root').get('pay')).toBeUndefined();
  mastery.record('doc', target, false, 1);
  expect(mastery.levels('doc', 'root').get('pay')).toBe('shaky');
  mastery.record('doc', target, true, 2);
  expect(mastery.levels('doc', 'root').get('pay')).toBe('shaky');
  expect(mastery.record('doc', target, true, 3)).toEqual({ right: 2, wrong: 1, streak: 2, at: 3 });
  expect(mastery.levels('doc', 'root').get('pay')).toBe('known');
  expect(mastery.levels('doc', 'other').size).toBe(0);
  expect(mastery.levels('other', 'root').size).toBe(0);
  expect(mastery.lastChecked('doc', 'root')).toBe(3);
  mastery.record('doc', { ...target, kind: 'connection' }, true, 4);
  expect(mastery.levels('doc', 'root').size).toBe(1);
  mastery.clear('doc');
  expect(mastery.levels('doc', 'root').size).toBe(0);
  expect(levelOf(undefined)).toBe('unseen');
});

it('keeps the most recently quizzed documents and survives bad storage', () => {
  const mastery = quizMastery();
  for (let i = 0; i <= MAX_DOCUMENTS; i++) mastery.record(`doc${i}`, target, true, i);
  expect(mastery.levels('doc0', 'root').size).toBe(0);
  expect(mastery.levels(`doc${MAX_DOCUMENTS}`, 'root').size).toBe(1);
  localStorage.setItem('zoomflow.quiz-mastery.v1', 'not json');
  expect(mastery.levels('doc1', 'root').size).toBe(0);
  expect(mastery.record('doc1', target, true, 1).streak).toBe(1);
});
