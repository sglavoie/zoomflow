import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chooseExample, openFolder, previewReady, withEditorView } from './helpers';

const stage = (page: Page) => page.locator('#viewer .zf-stage');
const toggle = (page: Page) => page.locator('#viewer .zf-backlinks-toggle');
const items = (page: Page) => page.locator('#viewer .zf-backlinks-panel li button');
const panel = (page: Page) => page.locator('#viewer .zf-backlinks-panel');

let temporary: string;
test.beforeEach(async ({ page }) => {
  temporary = mkdtempSync(join(tmpdir(), 'zoomflow-backlinks-'));
  const folder = join(temporary, 'atlas');
  mkdirSync(join(folder, 'shop'), { recursive: true });
  mkdirSync(join(folder, 'billing'));
  const files = {
    'index.d2': 'checkout: Checkout {link: ./shop/checkout.d2}\nbilling: Billing {link: "./billing/payments.d2#/Processing"}',
    'shop/checkout.d2': [
      'charge: Charge customer {link: "../billing/payments.d2#/Processing"}',
      'retry: Retry payment {link: "../billing/payments.d2#/Processing"}',
      'charge -> retry',
      'gone: Old flow {link: "../billing/payments.d2#/Missing"}',
    ].join('\n'),
    'shop/subscriptions.d2': 'renewals: {link: root.layers.Renewals}\nlayers: { Renewals: { renew: Renew subscription {link: "../billing/payments.d2#/Processing"} } }',
    'billing/payments.d2': 'processing: Processing {link: root.layers.Processing}\nlayers: { Processing: { authorize -> capture } }',
    'broken.d2': 'broken: {',
  };
  for (const [path, text] of Object.entries(files)) writeFileSync(join(folder, path), text);
  await page.goto('/');
  await openFolder(page, folder);
  await previewReady(page);
});
test.afterEach(() => rmSync(temporary, { recursive: true, force: true }));

async function openFile(page: Page, path: string) {
  await page.locator('#example-picker summary').click();
  await page.locator(`.example-option[title="atlas/${path}"]`).click();
  await expect(page.locator('#filename')).toHaveAttribute('title', `atlas/${path}`);
  await previewReady(page);
}

test('lists every element linking to a board across files and opens one, framed and pulsing, with Back returning', async ({ page }) => {
  await openFile(page, 'billing/payments.d2');
  await stage(page).locator('a[data-board="root.layers.Processing"]').click();
  await expect(stage(page)).toHaveAttribute('data-board', 'root.layers.Processing');
  // Other files compile in the background; a file that does not compile is reported, not fatal.
  await expect(toggle(page)).toHaveText('5 backlinks');
  await toggle(page).click();
  await expect(items(page).first()).toBeFocused();
  await expect(items(page)).toHaveText([
    'ProcessingPayments',
    'BillingIndex · index.d2',
    'Charge customerCheckout · shop/checkout.d2',
    'Retry paymentCheckout · shop/checkout.d2',
    'Renew subscriptionSubscriptions › renewals · shop/subscriptions.d2',
  ]);
  await expect(panel(page).locator('.zf-backlinks-status')).toHaveText('1 file did not compile, so its links are not included.');
  // Arrow keys move through the list; Enter opens the nested board of another file.
  await page.keyboard.press('End');
  await expect(items(page).last()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#filename')).toHaveAttribute('title', 'atlas/shop/subscriptions.d2');
  await expect(stage(page)).toHaveAttribute('data-board', 'root.layers.Renewals');
  const renew = stage(page).locator('[data-shape-id="renew"]');
  await expect(renew).toHaveClass(/zf-backlink-arrival/);
  await expect(renew).toHaveClass(/zf-source-selected/);
  await expect(renew).not.toHaveClass(/zf-backlink-arrival/, { timeout: 5000 });
  await expect(page.locator('#viewer .zf-breadcrumbs button')).toHaveText(['billing/payments', 'Subscriptions', 'renewals']);

  await page.goBack();
  await expect(page.locator('#filename')).toHaveAttribute('title', 'atlas/billing/payments.d2');
  await expect(stage(page)).toHaveAttribute('data-board', 'root.layers.Processing');
  await expect(toggle(page)).toHaveText('5 backlinks');
});

test('follows edits to the open file and leaves out unresolved links', async ({ page }) => {
  await openFile(page, 'shop/checkout.d2');
  // The root board of a file nothing links to but the index.
  await expect(toggle(page)).toHaveText('1 backlink');
  await withEditorView(page, (view) => view.dispatch({ changes: { from: view.state.doc.length, insert: '\nlayers: { Refunds: { back: Back to checkout {link: _} } }\nrefunds: Refunds {link: root.layers.Refunds}\nalso: Refunds again {link: root.layers.Refunds}' } }));
  await previewReady(page);
  await expect(toggle(page)).toHaveText('2 backlinks');
  await stage(page).locator('a[data-board="root.layers.Refunds"]').first().click();
  await expect(stage(page)).toHaveAttribute('data-board', 'root.layers.Refunds');
  await expect(toggle(page)).toHaveText('2 backlinks');
  await toggle(page).click();
  await expect(items(page)).toHaveText(['RefundsCheckout', 'Refunds againCheckout']);
  // Within one file, a backlink opens the board in place and Back returns.
  await items(page).nth(1).click();
  await expect(stage(page)).toHaveAttribute('data-board', 'root');
  await expect(stage(page).locator('[data-shape-id="also"]')).toHaveClass(/zf-backlink-arrival/);
  await page.goBack();
  await expect(stage(page)).toHaveAttribute('data-board', 'root.layers.Refunds');

  // Removing a link removes its backlink.
  await withEditorView(page, (view) => {
    const text = view.state.doc.toString();
    const from = text.indexOf('\nalso:');
    view.dispatch({ changes: { from, to: text.length } });
  });
  await previewReady(page);
  await expect(toggle(page)).toHaveText('1 backlink');
  await toggle(page).click();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await expect(toggle(page)).toBeFocused();
  await expect(stage(page)).toHaveAttribute('data-board', 'root.layers.Refunds');
});

test('says when nothing links to a board, and hides on a lone board', async ({ page }) => {
  await openFile(page, 'index.d2');
  await expect(toggle(page)).toHaveText('No backlinks');
  await toggle(page).click();
  await expect(panel(page)).toContainText('Nothing links to this board yet.');
  await chooseExample(page, /Flowchart basics/);
  await expect(page.locator('#viewer .zf-backlinks')).toBeHidden();
});
