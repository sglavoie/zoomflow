import { expect, test } from '@playwright/test';
import { previewReady, source, stubAiStatus } from './helpers';

test.beforeEach(async ({ page }) => { await stubAiStatus(page); });

const diagram = `cart: Cart
check: Card valid? {shape: diamond}
pay: Charge
fail: Error
cart -> check
check -> pay: Yes
check -> fail: No
pay.link: layers.pay
layers: {
  pay: {
    auth: Authorize
    capture: Capture
    refund: Refund
    auth -> capture
  }
}`;

test('Quiz walks the boards, blanks labels, grades from the diagram, and remembers mastery', async ({ page }) => {
  const bodies: Record<string, unknown>[] = [];
  await page.route('**/api/ai', async route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    bodies.push(body);
    if (body.task === 'grade') { await route.fulfill({ json: { verdict: 'partly', feedback: 'Close: it **captures** the money.' } }); return; }
    if (body.board === 'root') {
      await route.fulfill({ json: { items: [
        { type: 'label', target: 'cart', question: 'Where does shopping start?', options: [], branch: null, explanation: 'The cart holds the order.' },
        { type: 'next', target: 'check', question: 'Where does a declined card go?', options: ['cart', 'pay'], branch: 'No', explanation: 'Declined cards show an error.' },
        { type: 'choice', target: 'pay', question: 'Which step takes the money?', options: ['ghost', 'fail'], branch: null, explanation: 'Charge takes it.' },
      ] } });
      return;
    }
    await route.fulfill({ json: { items: [
      { type: 'explain', target: 'capture', question: 'What does this step do?', options: [], branch: null, explanation: 'It captures funds.' },
    ] } });
  });
  await page.goto('/'); await previewReady(page);
  await source(page).fill(diagram); await previewReady(page);

  await page.locator('#source-tab-ai').click();
  await page.getByRole('tab', { name: 'Quiz' }).click();
  const quiz = page.getByRole('tabpanel', { name: 'Quiz' });
  await expect(quiz.getByRole('list', { name: 'Progress by board' }).getByRole('listitem')).toHaveCount(2);
  await quiz.getByRole('button', { name: 'Start quiz' }).click();

  // Board one: every label is blank; the asked shape is marked.
  await expect(quiz.locator('.ai-quiz-question')).toHaveText('Where does shopping start?');
  const stage = page.locator('#viewer');
  await expect(stage.locator('[data-quiz-blank]')).toHaveCount(4);
  await expect(stage.locator('[data-shape-id="cart"]')).toHaveClass(/zf-quiz-target/);
  // The source would give the labels away.
  await expect(page.locator('#editor')).toHaveJSProperty('inert', true);
  expect(bodies[0].task).toBe('quiz');
  expect(bodies[0].focus).toContain('(id: cart');
  expect(bodies[0].prompt).toContain('Write 3 questions');

  await quiz.getByRole('textbox').fill('kart');
  await page.keyboard.press('Enter');
  await expect(quiz.locator('.ai-quiz-verdict')).toHaveText('Not quite');
  await expect(quiz.locator('.ai-quiz-answer-line')).toContainText('Answer: Cart');
  await quiz.getByRole('button', { name: 'I was right' }).click();
  await expect(quiz.locator('.ai-quiz-verdict')).toHaveText('Correct');
  // The answered shape shows its label again.
  await expect(stage.locator('[data-shape-id="cart"]')).not.toHaveAttribute('data-quiz-blank');
  await quiz.getByRole('button', { name: 'Next question' }).click();

  // The board fills back in after the label questions.
  await expect(stage.locator('[data-quiz-blank]')).toHaveCount(0);
  await expect(page.locator('#editor')).toHaveJSProperty('inert', false);
  await expect(quiz.locator('.ai-quiz-hint')).toHaveText('Follow the “No” branch.');
  // Charge also comes after the check (on Yes), so it is never offered as a wrong answer.
  await expect(quiz.getByRole('button', { name: 'Charge' })).toHaveCount(0);
  await quiz.getByRole('button', { name: 'Cart' }).click();
  await expect(quiz.locator('.ai-quiz-verdict')).toHaveText('Not quite');
  await expect(quiz.locator('.ai-quiz-answer-line')).toContainText('Answer: Error');
  await quiz.getByRole('button', { name: 'Next question' }).click();

  // The made-up option was dropped; the choice question does not mark its answer.
  await expect(quiz.locator('.ai-quiz-option')).toHaveCount(3);
  await expect(stage.locator('.zf-quiz-target')).toHaveCount(0);
  await quiz.getByRole('button', { name: 'Charge' }).click();
  await expect(quiz.locator('.ai-quiz-verdict')).toHaveText('Correct');
  await quiz.getByRole('button', { name: 'Next question' }).click();

  // The missed question comes back once.
  await expect(quiz.locator('.ai-quiz-kind')).toHaveText('What comes next? · again');
  await quiz.getByRole('button', { name: 'Error' }).click();
  await quiz.getByRole('button', { name: 'Next board' }).click();

  // Board two: the canvas drills in, and an explain answer is graded by the AI.
  await expect(page.locator('#viewer .zf-stage')).toHaveAttribute('data-board', 'root.layers.pay');
  await expect(quiz.locator('.ai-quiz-question')).toHaveText('What does this step do?');
  await quiz.getByRole('textbox').fill('It takes the payment');
  await quiz.getByRole('button', { name: 'Check' }).click();
  await expect(quiz.locator('.ai-quiz-verdict')).toHaveText('Partly right');
  await expect(quiz.locator('.ai-quiz-explanation strong')).toHaveText('captures');
  const grade = bodies.find(body => body.task === 'grade')!;
  expect(grade.prompt).toContain("Learner's answer: It takes the payment");
  expect(grade.focus).toContain('Label: "Capture"');

  // Ask why opens the element's Ask AI card with a question ready.
  await quiz.getByRole('button', { name: 'Ask why' }).click();
  const card = page.getByRole('dialog', { name: 'Ask about “Capture”' });
  await expect(card.getByRole('textbox', { name: 'Question' })).toHaveValue(/What does this step do/);
  await page.keyboard.press('Escape');

  await quiz.getByRole('button', { name: 'Finish' }).click();
  await expect(quiz.locator('.ai-quiz-summary')).toContainText('3 of 5 right across 2 boards');
  await expect(quiz.locator('.ai-quiz-weak')).toContainText('Card valid?');
  await expect(quiz.locator('.ai-quiz-board-count').first()).toContainText('to review');
});

test('Quiz pauses on a board and resumes there after a reload', async ({ page }) => {
  await page.route('**/api/ai', route => route.fulfill({ json: { items: [
    { type: 'choice', target: 'b', question: 'Which comes last?', options: ['a'], branch: null, explanation: 'B ends it.' },
    { type: 'choice', target: 'a', question: 'Which comes first?', options: ['b'], branch: null, explanation: 'A starts it.' },
  ] } }));
  await page.goto('/'); await previewReady(page);
  await source(page).fill('a: Alpha\nb: Beta\na -> b'); await previewReady(page);
  await page.locator('#source-tab-ai').click();
  await page.getByRole('tab', { name: 'Quiz' }).click();
  const quiz = page.getByRole('tabpanel', { name: 'Quiz' });
  await quiz.getByRole('button', { name: 'Start quiz' }).click();
  // No score until something has been answered.
  await expect(quiz.locator('.ai-quiz-progress')).toHaveText('Board 1 of 1 · Question 1 of 2');
  await quiz.getByRole('button', { name: 'Beta' }).click();
  await quiz.getByRole('button', { name: 'Next question' }).click();
  await expect(quiz.locator('.ai-quiz-question')).toHaveText('Which comes first?');
  await quiz.getByRole('button', { name: 'End quiz' }).click();

  await page.reload(); await previewReady(page);
  await page.locator('#source-tab-ai').click();
  await page.getByRole('tab', { name: 'Quiz' }).click();
  await quiz.getByRole('button', { name: /^Resume on / }).click();
  await expect(quiz.locator('.ai-quiz-question')).toHaveText('Which comes first?');
  await expect(quiz.locator('.ai-quiz-progress')).toContainText('Question 2 of 2 · 1/1 right');
});

test('Skipping a board while its questions load moves straight on to the next board', async ({ page }) => {
  let first = true;
  await page.route('**/api/ai', async route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    if (first && body.board === 'root') { first = false; await new Promise(resolve => setTimeout(resolve, 1500)); }
    await route.fulfill({ json: { items: [
      { type: 'choice', target: body.board === 'root' ? 'cart' : 'capture', question: 'Which one?', options: [], branch: null, explanation: '' },
    ] } }).catch(() => {});
  });
  await page.goto('/'); await previewReady(page);
  await source(page).fill(diagram); await previewReady(page);
  await page.locator('#source-tab-ai').click();
  await page.getByRole('tab', { name: 'Quiz' }).click();
  const quiz = page.getByRole('tabpanel', { name: 'Quiz' });
  await quiz.getByRole('button', { name: 'Start quiz' }).click();
  await expect(quiz.locator('.ai-quiz-loading')).toBeVisible();
  await quiz.getByRole('button', { name: 'Skip board' }).click();
  await expect(quiz.locator('.ai-quiz-progress')).toContainText('Board 2 of 2');
  await expect(quiz.locator('.ai-quiz-question')).toHaveText('Which one?');
  await page.waitForTimeout(1800);
  await expect(quiz.locator('.ai-quiz-question')).toHaveText('Which one?');
  await expect(quiz.locator('.ai-quiz-status')).toHaveText('');
});

test('Tailor a quiz: start from a board, practise a focus, and choose the formats', async ({ page }) => {
  const bodies: Record<string, unknown>[] = [];
  await page.route('**/api/ai', async route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    bodies.push(body);
    // Nothing on the root board is about capturing funds; the detail board has one question.
    if (body.board === 'root') { await route.fulfill({ json: { items: [] } }); return; }
    await route.fulfill({ json: { items: [
      { type: 'next', target: 'auth', question: 'What follows authorization?', options: [], branch: null, explanation: 'Capture takes the funds.' },
      { type: 'label', target: 'capture', question: 'The step that takes the funds?', options: [], branch: null, explanation: '' },
    ] } });
  });
  await page.goto('/'); await previewReady(page);
  await source(page).fill(diagram); await previewReady(page);
  await page.locator('#source-tab-ai').click();
  await page.getByRole('tab', { name: 'Quiz' }).click();
  const quiz = page.getByRole('tabpanel', { name: 'Quiz' });
  const setup = quiz.getByRole('group', { name: 'Tailor this quiz' });

  // From the whole diagram, with a focus and only next-step questions: the root board has nothing on the focus.
  await expect(setup.getByLabel('Start from')).toHaveValue('');
  await expect(setup.locator('.ai-quiz-field-note').first()).toHaveText('2 boards to quiz.');
  await setup.getByLabel('Focus').fill('capturing the money');
  for (const name of ['Name the hidden shape', 'Multiple choice', 'Explain in your words']) await setup.getByLabel(name).uncheck();
  // The last format cannot be unchecked.
  await expect(setup.getByLabel('What comes next?')).toBeDisabled();
  await quiz.getByRole('button', { name: 'Start quiz' }).click();

  await expect(page.locator('#viewer .zf-stage')).toHaveAttribute('data-board', 'root.layers.pay');
  await expect(quiz.locator('.ai-quiz-topic')).toHaveText('Focus: capturing the money');
  // The hidden-label question was not a chosen format, so only the next-step one is asked.
  await expect(quiz.locator('.ai-quiz-progress')).toContainText('Board 2 of 2 · Question 1 of 1');
  await expect(quiz.locator('.ai-quiz-question')).toHaveText('What follows authorization?');
  expect(bodies[0].prompt).toContain('every question must be about it: "capturing the money"');
  expect(bodies[0].prompt).toContain('Use only the "next" format');
  await quiz.getByRole('button', { name: 'Capture' }).click();
  await quiz.getByRole('button', { name: 'Finish' }).click();
  await expect(quiz.locator('.ai-quiz-status')).toHaveText('Skipped 1 board with nothing on your focus.');

  // The setup is remembered; starting from the detail board asks only about it.
  await expect(setup.getByLabel('Focus')).toHaveValue('capturing the money');
  await setup.getByLabel('Start from').selectOption({ label: 'Order flow › Charge' });
  await expect(setup.locator('.ai-quiz-field-note').first()).toHaveText('This board and the boards it opens: 1 to quiz.');
  const before = bodies.length;
  await quiz.getByRole('button', { name: 'Quiz again' }).click();
  await expect(quiz.locator('.ai-quiz-progress')).toContainText('Board 1 of 1');
  expect(bodies.slice(before).map(body => body.board)).toEqual(['root.layers.pay']);
});

test('Quiz starts from the board on view until another starting point is chosen', async ({ page }) => {
  await page.goto('/'); await previewReady(page);
  await source(page).fill(diagram); await previewReady(page);
  await page.locator('#viewer [data-shape-id="pay"]').locator('xpath=ancestor::*[local-name()="a"][1]').click();
  await expect(page.locator('#viewer .zf-stage')).toHaveAttribute('data-board', 'root.layers.pay');
  await page.locator('#source-tab-ai').click();
  await page.getByRole('tab', { name: 'Quiz' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Quiz' }).getByLabel('Start from')).toHaveValue('root.layers.pay');
});

test('Answer on the canvas and by key: the spotlight, typed labels, picks, and the next board already written', async ({ page }) => {
  const boards: string[] = [];
  await page.route('**/api/ai', async route => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    boards.push(body.board as string);
    if (body.board === 'root') {
      await route.fulfill({ json: { items: [
        { type: 'label', target: 'cart', question: 'Where does shopping start?', options: [], branch: null, explanation: '' },
        { type: 'next', target: 'check', question: 'Where does a valid card go?', options: ['cart', 'fail'], branch: 'Yes', explanation: '' },
        { type: 'choice', target: 'fail', question: 'Which step shows a problem?', options: ['cart', 'pay'], branch: null, explanation: '' },
      ] } });
      return;
    }
    await route.fulfill({ json: { items: [
      { type: 'choice', target: 'capture', question: 'Which step takes the funds?', options: ['auth'], branch: null, explanation: '' },
    ] } });
  });
  await page.goto('/'); await previewReady(page);
  await source(page).fill(diagram); await previewReady(page);
  await page.locator('#source-tab-ai').click();
  await page.getByRole('tab', { name: 'Quiz' }).click();
  const quiz = page.getByRole('tabpanel', { name: 'Quiz' });
  const stage = page.locator('#viewer');
  await quiz.getByRole('button', { name: 'Start quiz' }).click();

  // A hidden label: blank shapes show a placeholder, the letters typed appear in the shape, and shapes far from it dim.
  await expect(quiz.locator('.ai-quiz-question')).toHaveText('Where does shopping start?');
  await expect(stage.locator('[data-shape-id="cart"] .zf-quiz-placeholder')).toHaveCount(1);
  await expect(stage.locator('.zf-quiz-dim').first()).toBeAttached();
  await quiz.getByRole('textbox').fill('Car');
  await expect(stage.locator('[data-shape-id="cart"] .zf-quiz-typed')).toHaveText('Car');
  await expect(stage.locator('[data-shape-id="cart"] .zf-quiz-typed')).toBeVisible();
  await quiz.getByRole('textbox').fill('Cart');
  await page.keyboard.press('Enter');
  await expect(quiz.locator('.ai-quiz-verdict')).toHaveText('Correct');
  await expect(stage.locator('.zf-quiz-typed')).toHaveCount(0);
  await expect(stage.locator('[data-shape-id="cart"] .zf-quiz-placeholder')).toHaveCount(0);
  // The next board's questions are asked for while this board is answered.
  await expect.poll(() => boards).toEqual(['root', 'root.layers.pay']);
  await page.keyboard.press('n');

  // What comes next: the arrows out of the asked shape are hidden, the options are numbered on the canvas, and a
  // shape that is not an option cannot be picked.
  await expect(quiz.locator('.ai-quiz-question')).toHaveText('Where does a valid card go?');
  await expect(stage.locator('.zf-quiz-hidden')).toHaveCount(2);
  // Error also follows the check (on No), so only Charge and Cart are offered.
  await expect(stage.locator('.zf-quiz-badge')).toHaveCount(2);
  await expect(stage.locator('[data-shape-id="pay"] .zf-quiz-badge')).toBeAttached();
  await stage.locator('[data-shape-id="pay"]').click();
  await expect(quiz.locator('.ai-quiz-verdict')).toHaveText('Correct');
  await expect(stage.locator('.zf-quiz-hidden')).toHaveCount(0);
  await expect(stage.locator('.zf-quiz-right [data-shape-id="pay"], [data-shape-id="pay"].zf-quiz-right')).toHaveCount(1);
  // The click answered; it did not drill into Charge's board.
  await expect(page.locator('#viewer .zf-stage')).toHaveAttribute('data-board', 'root');
  await page.keyboard.press('Enter');

  // Multiple choice by number key; a wrong pick is marked on the canvas beside the right one.
  await expect(quiz.locator('.ai-quiz-question')).toHaveText('Which step shows a problem?');
  const options = await quiz.locator('.ai-quiz-option').evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.option));
  const wrong = options.findIndex(id => id !== 'fail');
  await page.keyboard.press(String(wrong + 1));
  await expect(quiz.locator('.ai-quiz-verdict')).toHaveText('Not quite');
  await expect(stage.locator(`.zf-quiz-wrong [data-shape-id="${options[wrong]}"], [data-shape-id="${options[wrong]}"].zf-quiz-wrong`)).toHaveCount(1);
  await expect(stage.locator('.zf-quiz-right [data-shape-id="fail"], [data-shape-id="fail"].zf-quiz-right')).toHaveCount(1);
  await page.keyboard.press('n');
  // The miss comes back; skip it by key.
  await expect(quiz.locator('.ai-quiz-kind')).toHaveText('Multiple choice · again');
  await page.keyboard.press('s');

  // The next board was written while the first was answered, so no second request is made for it.
  await expect(page.locator('#viewer .zf-stage')).toHaveAttribute('data-board', 'root.layers.pay');
  await expect(quiz.locator('.ai-quiz-question')).toHaveText('Which step takes the funds?');
  expect(boards).toEqual(['root', 'root.layers.pay']);
});
