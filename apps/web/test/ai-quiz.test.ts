// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import type { Board } from '@zoomflow/core';
import { setupAiQuiz } from '../src/ai-quiz';
import { paneScope } from '../src/pane-scope';
import { quizMastery } from '../src/quiz-mastery';

// happy-dom has no Option constructor.
globalThis.Option ??= new Proxy(HTMLOptionElement, {
  construct: (_, [text, value]) => Object.assign(document.createElement('option'), { textContent: text, value }),
});

it('resumes graded feedback without counting the same question twice', async () => {
  const panel = document.createElement('div');
  panel.innerHTML = '<form data-part="ai-form"></form><div data-part="ai-settings"></div>';
  const board = { id: 'root', name: 'Root', diagram: { shapes: [{ id: 'a' }, { id: 'b' }], connections: [] } } as unknown as Board;
  const assistant = { availability: async () => ({ available: true, message: '', unsupported: false }), quiz: async () => ({ items: [
    { type: 'choice', target: 'b', question: 'Which comes last?', options: ['a'], branch: null, explanation: '' },
  ] }) };
  const quiz = setupAiQuiz(paneScope('a', panel), panel, {
    assistant: () => assistant, boards: () => new Map([['root', board]]), names: () => undefined,
    document: () => 'doc', current: () => 'root', files: () => undefined, linkedFiles: () => [],
    stage: document.createElement('div'), navigate: vi.fn(), frame: vi.fn(), overview: vi.fn(),
    askWhy: vi.fn(), openFile: vi.fn(), status: vi.fn(),
  });
  const button = (name: string) => [...panel.querySelectorAll('button')].find(el => el.textContent.startsWith(name))!;
  try {
    quiz.open();
    await vi.waitFor(() => expect(button('Start quiz').disabled).toBe(false));
    button('Start quiz').click();
    await vi.waitFor(() => expect(panel.querySelector('[data-option="b"]')).toBeTruthy());
    panel.querySelector<HTMLButtonElement>('[data-option="b"]')!.click();
    expect(panel.querySelector('.ai-quiz-verdict')?.textContent).toBe('Correct');
    button('End quiz').click();
    button('Resume').click();
    await vi.waitFor(() => expect(panel.querySelector('.ai-quiz-question')?.textContent).toBe('Which comes last?'));
    expect(panel.querySelector('.ai-quiz-verdict')?.textContent).toBe('Correct');
    expect(panel.querySelector('[data-option]')).toBeNull();
    button('Finish').click();
    expect(panel.querySelector('.ai-quiz-summary')?.textContent).toContain('1 of 1 right');
    expect(quizMastery().levels('doc', 'root').get('b')).toBe('shaky');
  } finally {
    quiz.dispose();
    localStorage.clear();
  }
});
