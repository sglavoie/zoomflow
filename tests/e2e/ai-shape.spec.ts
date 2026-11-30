import { expect, test } from '@playwright/test';
import { editorText, previewReady, source, stubAiStatus } from './helpers';

test.beforeEach(async ({ page }) => { await stubAiStatus(page); });

test('Ask AI on a shape sends the shape as focus, keeps a thread, and applies a proposed change on request', async ({ page }) => {
  const bodies: Record<string, unknown>[] = [];
  const replies = [
    { source: null, reply: '**Pay** charges the card.\n\n- after *Cart*\n- before Ship' },
    { source: 'cart: Cart\npay: Payment\nship: Ship\ncart -> pay -> ship\npay.tooltip: "Charges the card"', reply: 'Renamed it to Payment.' },
  ];
  await page.route('**/api/ai', async route => {
    bodies.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({ json: replies[bodies.length - 1] });
  });
  await page.goto('/'); await previewReady(page);
  await source(page).fill('cart: Cart\npay: Pay\nship: Ship\ncart -> pay -> ship'); await previewReady(page);

  const pay = page.locator('#viewer [data-shape-id="pay"]');
  await pay.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Actions for Pay' });
  const item = menu.getByRole('menuitem', { name: 'Ask AI…', exact: true });
  await expect(item).toHaveAttribute('aria-keyshortcuts', 'A');
  await item.click();

  const card = page.getByRole('dialog', { name: 'Ask about “Pay”' });
  await expect(card).toBeVisible();
  await expect(card.locator('.ai-ask-where')).toHaveText(/^Shape · \S/);
  await expect(card.getByRole('textbox', { name: 'Question' })).toBeFocused();
  // The card sits beside the shape, not over it.
  const shapeBox = (await pay.boundingBox())!;
  const cardBox = (await card.boundingBox())!;
  expect(cardBox.x >= shapeBox.x + shapeBox.width || cardBox.x + cardBox.width <= shapeBox.x || cardBox.y >= shapeBox.y + shapeBox.height).toBe(true);

  await card.getByRole('button', { name: 'Explain this', exact: true }).click();
  await expect(card.locator('.ai-turn-answer strong')).toHaveText('Pay');
  await expect(card.locator('.ai-turn-answer li')).toHaveText(['after Cart', 'before Ship']);
  expect(bodies[0].prompt).toBe('Explain this');
  expect(bodies[0].focus).toContain('Label: "Pay"');
  expect(bodies[0].focus).toContain('Incoming connections:\n  - "Cart" -> "Pay"');
  expect(bodies[0].thread).toEqual([]);
  expect(bodies[0].source).toContain('pay: Pay');

  await card.getByRole('textbox', { name: 'Question' }).fill('Rename it to Payment');
  await page.keyboard.press('Enter');
  await expect(card.getByRole('button', { name: 'Apply change' })).toBeVisible();
  expect(bodies[1].thread).toEqual([{ question: 'Explain this', answer: replies[0].reply }]);
  // Nothing changes until the reader applies it.
  expect(await editorText(page)).toContain('pay: Pay\n');
  await card.getByRole('button', { name: 'Apply change' }).click();
  await expect(card.locator('.ai-ask-status')).toContainText('Diagram updated');
  await expect.poll(() => editorText(page)).toContain('pay: Payment');
  await expect(page.locator('#ai-undo')).toBeVisible();

  // The thread comes back after closing and reopening, by keyboard too.
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();
  await previewReady(page);
  await page.locator('#viewer [data-shape-id="pay"]').focus();
  await page.keyboard.press('a');
  const reopened = page.getByRole('dialog', { name: 'Ask about “Payment”' });
  await expect(reopened.locator('.ai-turn')).toHaveCount(2);
  await reopened.getByRole('button', { name: 'Clear thread' }).click();
  await expect(reopened.locator('.ai-turn')).toHaveCount(0);
});

test('Ask AI on a connection and pin an answer as a note', async ({ page }) => {
  await page.route('**/api/ai', route => route.fulfill({ json: { source: null, reply: 'The **order** moves to payment.' } }));
  await page.goto('/'); await previewReady(page);
  await source(page).fill('cart: Cart\npay: Pay\ncart -> pay: checkout'); await previewReady(page);
  const edge = page.locator('#viewer [data-connection-id]').first();
  const box = (await edge.locator('path').first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  await page.getByRole('menu', { name: 'Actions for connection Cart → Pay' }).getByRole('menuitem', { name: 'Ask AI…' }).click();
  const card = page.getByRole('dialog', { name: 'Ask about “Cart → Pay”' });
  await expect(card.locator('.ai-ask-where')).toHaveText(/^Connection · \S/);
  await card.getByRole('button', { name: 'Why does it connect here?' }).click();
  await card.getByRole('button', { name: 'Pin as note' }).click();
  await expect(card.getByRole('button', { name: 'Pinned' })).toBeDisabled();
  await expect.poll(() => editorText(page)).toContain('(cart -> pay)[0].tooltip: "The order moves to payment."');
});

test('Pin as note explains why builder boards cannot take a note', async ({ page }) => {
  await page.route('**/api/ai', route => route.fulfill({ json: { source: null, reply: 'Browsing comes first.' } }));
  await page.goto('/'); await previewReady(page);
  await page.locator('#viewer [data-shape-id="Browse"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Ask AI…' }).click();
  const card = page.getByRole('dialog', { name: /Ask about/ });
  await card.getByRole('button', { name: 'Explain this' }).click();
  const pin = card.getByRole('button', { name: 'Pin as note' });
  await expect(pin).toBeDisabled();
  await expect(pin).toHaveAttribute('title', /flow builder/);
});

test('Ask AI explains a static build without an AI endpoint', async ({ page }) => {
  await page.unrouteAll();
  await page.route('**/api/ai/status', route => route.fulfill({ status: 404, body: 'Not found' }));
  await page.goto('/'); await previewReady(page);
  await page.locator('#viewer [data-shape-id="Browse"]').focus();
  await page.keyboard.press('a');
  const card = page.getByRole('dialog', { name: /Ask about/ });
  await expect(card.locator('.ai-ask-status')).toContainText('pnpm dev');
  await expect(card.getByRole('button', { name: 'Ask', exact: true })).toBeDisabled();
  await expect(card.getByRole('button', { name: 'Explain this' })).toBeDisabled();
});
