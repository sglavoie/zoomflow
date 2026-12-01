import { expect, test } from '@playwright/test';
import { openDownloads } from './menu';
import { pathToFileURL } from 'node:url';
import { download } from './export-helpers';
import { source, previewReady, chooseProjectFile, openFolder } from './helpers';

/** Phone layouts: the Preview/Source switch, compact tools and the on-screen keyboard. */

test('mobile source view gives the editor room with secondary controls collapsed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.zf-stage > svg')).toBeVisible();
  await page.locator('#mobile-source').click();
  await expect(page.locator('#preview-pane')).toBeHidden();
  const editor = page.locator('#editor');
  expect((await editor.boundingBox())!.height).toBeGreaterThanOrEqual(320);
  expect((await editor.boundingBox())!.y).toBeLessThan(700);
  await expect(page.locator('#header-more-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#source-tab-source')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#ai-assistant')).toBeHidden();
  await expect(page.locator('#lint-details')).toBeHidden();
  await page.locator('#source-tab-ai').click();
  await page.locator('#ai-tab-settings').click();
  await expect(editor).toBeHidden();
  await page.locator('#source-tab-source').click();
  expect((await editor.boundingBox())!.height).toBeGreaterThanOrEqual(320);
  await source(page).fill('mobile: Editable');
  await expect(page.locator('.zf-stage')).toContainText('Editable');
});

test('selecting a shape on a phone reveals its source', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/'); await previewReady(page);
  await page.locator('#file').setInputFiles('fixtures/order.d2'); await previewReady(page);
  await expect(page.locator('.zf-stage [data-shape-id="Browse"]')).toBeVisible();
  await page.locator('.zf-stage [data-shape-id="Browse"]').click();
  await expect(page.locator('#mobile-source')).toHaveAttribute('aria-pressed', 'true');
  await expect(source(page)).toBeFocused();
  await page.locator('#mobile-preview').click();
  await expect(page.locator('.zf-stage > svg')).toBeVisible();
});

test('mobile first fit fills the canvas and diagnostics lead to the source', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.locator('.zf-stage > svg')).toBeVisible();
  const coverage = await page.locator('.zf-stage').evaluate((stage) => {
    const shapes = [...stage.querySelectorAll('[data-shape-id]')].map((shape) => shape.getBoundingClientRect());
    return (Math.max(...shapes.map((box) => box.right)) - Math.min(...shapes.map((box) => box.left))) /
      stage.getBoundingClientRect().width;
  });
  expect(coverage).toBeGreaterThan(0.8);
  await page.locator('#mobile-source').click();
  await source(page).fill('broken: {');
  await expect(page.locator('#preview-status')).toHaveText('Preview out of date');
  // The brand mark and the longer error label must share the original header row.
  const header = await page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    return { brandRight: box('header > strong').right, previewLeft: box('#mobile-preview').left,
      sourceRight: box('#mobile-source').right, viewLeft: box('#workspace-view').left,
      switchBottom: box('#mobile-view-switch').bottom, secondRowTop: box('.header-controls').top };
  });
  expect(header.brandRight).toBeLessThanOrEqual(header.previewLeft);
  expect(header.sourceRight).toBeLessThanOrEqual(header.viewLeft);
  expect(header.switchBottom).toBeLessThanOrEqual(header.secondRowTop);
  await page.locator('#mobile-preview').click();
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-preview-state', 'stale');
  await page.locator('#mobile-source').click();
  await page.locator('#show-diagnostics').click();
  await expect(page.locator('.cm-panel-lint')).toBeVisible();
  await expect(page.locator('.cm-panel-lint .cm-diagnostic').first()).toBeVisible();
});

test('mobile project switches retain Source and each file selection', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/'); await previewReady(page);
  await openFolder(page, 'fixtures/browser-project'); await previewReady(page);
  await page.locator('#mobile-source').click();
  await source(page).press('ControlOrMeta+End');
  await chooseProjectFile(page, 'lib/nodes.d2');
  await expect(source(page)).toBeVisible();
  await source(page).fill('Imported: Updated'); await previewReady(page);
  await chooseProjectFile(page, 'main.d2');
  await expect(source(page)).toBeVisible();
  await expect(page.locator('#mobile-source')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.zf-stage')).toContainText('Updated');
});

test('expanded tools remain scrollable with a short viewport and larger text', async ({ page }) => {
  await page.route('**/api/ai/status', (route) => route.fulfill({ json: { available: true } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/'); await previewReady(page);
  await page.locator('#mobile-source').click();
  await page.locator('#source-tab-ai').click();
  await page.locator('#ai-tab-settings').click();
  for (const size of [{ width: 390, height: 844 }, { width: 390, height: 450 }, { width: 844, height: 390 }]) {
    await page.setViewportSize(size);
    await expect.poll(() => page.evaluate(() => document.body.clientHeight)).toBe(size.height);
    await page.locator('#source-tab-ai').click();
    const panel = (await page.locator('#ai-assistant').boundingBox())!;
    expect(panel.y + panel.height).toBeLessThanOrEqual(size.height + 1);
    await page.locator('#ai-tab-ask').click();
    await page.locator('#ai-prompt').fill('Keep this prompt');
    await page.locator('#source-tab-source').click();
    const editor = (await page.locator('#editor').boundingBox())!;
    expect(editor.height).toBeGreaterThan(70);
    expect(editor.y + editor.height).toBeLessThanOrEqual(size.height + 1);
    await source(page).fill('a: Still editable'); await previewReady(page);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addStyleTag({ content: 'button, summary, select, .pane-title, .status-copy, #draft-status, #ai-form input, #ai-form textarea { font-size: 18px !important; }' });
  await source(page).fill('a: Larger text'); await previewReady(page);
  expect((await page.locator('#editor').boundingBox())!.height).toBeGreaterThan(160);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('visual viewport keyboard resize keeps the editor above the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/'); await previewReady(page);
  await page.locator('#mobile-source').click();
  await source(page).focus();
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { configurable: true, get: () => 430 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  const bounds = (await page.locator('#editor').boundingBox())!;
  expect(bounds.height).toBeGreaterThan(80);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(431);
  await source(page).fill('a: Keyboard edit'); await previewReady(page);
  await page.evaluate(() => {
    delete (window.visualViewport as unknown as { height?: number }).height;
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  expect((await page.locator('#editor').boundingBox())!.height).toBeGreaterThan(bounds.height);
});

test('mobile canvas controls do not cover the diagram', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await previewReady(page);
  const canvas = (await page.locator('.zf-stage').boundingBox())!;
  expect(canvas.height).toBeGreaterThan(260);
  expect((await page.locator('header').boundingBox())!.height).toBeLessThan(120);
  for (const selector of ['.zf-zoom-controls', '.zf-fullscreen-toggle']) {
    expect((await page.locator(selector).boundingBox())!.y).toBeGreaterThanOrEqual(canvas.y + canvas.height);
  }
  await openDownloads(page);
  const menu = (await page.locator('#header-more-content').boundingBox())!;
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(390);
});

test.describe('phone workspace', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('touch guidance and empty boards lead back to source without inserting text', async ({ page }) => {
    await page.goto('/'); await previewReady(page);
    await expect(page.locator('.zf-pan-hint')).toHaveText('Tap the arrow on Checkout to explore · Pinch to zoom');
    await page.getByRole('link', { name: 'Open Checkout board', exact: true }).locator('.appendix-icon').tap();
    await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', 'root.layers.checkout');
    await page.locator('#mobile-source').tap();
    expect((await page.locator('#editor').boundingBox())!.y).toBeLessThan(260);
    await source(page).fill(''); await previewReady(page);
    await page.locator('#mobile-preview').tap();
    await expect(page.getByRole('button', { name: 'Add first step', exact: true })).toBeVisible();
    await expect(page.locator('.zf-pan-hint')).toBeHidden();
    await page.getByRole('button', { name: 'Edit source', exact: true }).tap();
    await expect(source(page)).toBeFocused();
    await expect(source(page)).toHaveText('');
  });

  test('AI review survives time and failed requests, jumps to changes, and preserves Undo after dismissal', async ({ page }) => {
    await page.clock.install();
    const original = Array.from({ length: 70 }, (_, i) => `n${i}: Node ${i}`).join('\n');
    const changed = original.replace('n60: Node 60', 'n60: Updated by AI');
    await page.route('**/api/ai/status', (route) => route.fulfill({ json: { available: true } }));
    await page.route('**/api/ai', (route) => route.fulfill({ json: { reply: 'Updated one label.', source: changed } }));
    await page.goto('/'); await previewReady(page);
    await page.locator('#mobile-source').click();
    await source(page).fill(original); await previewReady(page);
    await page.locator('#source-tab-ai').click();
    await page.locator('#ai-prompt').fill('Update node 60');
    await page.locator('#ai-send').click();
    await expect(page.locator('#ai-change-summary')).toContainText('1 source line');
    await previewReady(page);
    await page.clock.fastForward(20_000);
    await page.route('**/api/ai', (route) => route.fulfill({ status: 500, json: { error: 'Try again.' } }));
    await page.locator('#ai-prompt').fill('Try another change');
    await page.locator('#ai-send').click();
    await expect(page.locator('#ai-status')).toHaveAttribute('data-kind', 'error');
    await expect(page.locator('#ai-change-summary')).toBeEnabled();
    await page.locator('#ai-change-summary').click();
    await expect(source(page)).toBeFocused();
    await expect(page.locator('.zf-ai-changed')).toContainText('Updated by AI');
    await expect(page.locator('.zf-ai-changed')).toBeInViewport();
    await page.locator('#ai-dismiss-highlights').click();
    await expect(page.locator('.zf-ai-changed')).toHaveCount(0);
    await expect(page.locator('#ai-change-summary')).toBeDisabled();
    await expect(page.locator('#ai-undo')).toBeVisible();
    await page.locator('#ai-undo').click();
    await previewReady(page);
    expect(await source(page).innerText()).toContain('Node 60');
    await expect(page.locator('#ai-undo')).toBeHidden();
  });
});

test.describe('readable phone canvas', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  for (const offline of [false, true]) test(`shows the whole starter flow on a phone${offline ? ' offline' : ''}`, async ({ page, context }, info) => {
    await page.goto('/'); await previewReady(page);
    if (offline) {
      const path = await download(page, 'html', info);
      await context.setOffline(true);
      await page.goto(pathToFileURL(path).href);
      await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', 'root');
    }
    const stage = page.locator('#viewer .zf-stage');
    const textSize = await stage.locator('[data-shape-id="Browse"] text').evaluate(node =>
      parseFloat(getComputedStyle(node).fontSize) * Math.abs((node as SVGGraphicsElement).getScreenCTM()!.a));
    expect(textSize).toBeGreaterThanOrEqual(11);
    const first = (await stage.locator('[data-shape-id="Browse"]').boundingBox())!;
    expect(first.x).toBeGreaterThanOrEqual((await stage.boundingBox())!.x);
    const overview = page.getByRole('button', { name: 'Overview (fit diagram)', exact: true });
    await expect(overview).toContainText('Overview');
    await expect(overview).toBeDisabled();
    await expect(page.locator('.zf-zoom-controls span')).toHaveText('Fitted');
    await expect(stage.locator('[data-shape-id]')).toHaveCount(3);
    const fitted = await stage.locator(':scope > svg').getAttribute('viewBox');
    for (const shape of await stage.locator('[data-shape-id]').all()) {
      const box = (await shape.boundingBox())!;
      const canvas = (await stage.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(canvas.y);
      expect(box.y + box.height).toBeLessThanOrEqual(canvas.y + canvas.height);
      expect(box.x).toBeGreaterThanOrEqual(canvas.x);
      expect(box.x + box.width).toBeLessThanOrEqual(canvas.x + canvas.width);
    }
    await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
    await overview.click();
    await expect(stage.locator(':scope > svg')).toHaveAttribute('viewBox', fitted!);
    await page.getByRole('link', { name: 'Open Checkout board', exact: true }).locator('.appendix-icon').click();
    await page.locator('.zf-breadcrumbs button').first().click();
    await expect(stage).toHaveAttribute('data-board', 'root');
    const restored = (await stage.locator(':scope > svg').getAttribute('viewBox'))!.split(' ').map(Number);
    // Browser SVG matrix round trips can differ by fractions of a screen pixel.
    fitted!.split(' ').map(Number).forEach((value, i) => expect(Math.abs(restored[i] - value)).toBeLessThan(0.1));
  });

  test('only zooms the initial phone view when fitted labels fall below 11 px', async ({ page }) => {
    await page.goto('/'); await previewReady(page);
    await page.locator('#file').setInputFiles({ name: 'wide.d2', mimeType: 'text/plain',
      buffer: Buffer.from('direction: right\na -> b -> c -> d -> e -> f') });
    await previewReady(page);
    const size = () => page.locator('.zf-stage text').first().evaluate(node =>
      parseFloat(getComputedStyle(node).fontSize) * Math.abs((node as SVGGraphicsElement).getScreenCTM()!.a));
    const initial = await size();
    await expect(page.getByRole('button', { name: 'Overview (fit diagram)', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Overview (fit diagram)', exact: true }).click();
    expect(await size()).toBeLessThan(11);
    expect(initial).toBeGreaterThan(await size());
  });
});
