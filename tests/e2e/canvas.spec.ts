import { expect, test } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { selectMenuOption, downloadExport } from './menu';
import { comparesVisuals, source, previewReady, stubAiStatus, selectSource, cursorAt, insideStage } from './helpers';

/** Diagram canvas: zoom, pan, fit, keyboard and touch navigation, and source reveal. */

test('preview zooms and pans, then fits again', async ({ page }) => {
  await page.goto('/'); await previewReady(page);
  // Compare fit against settled geometry, after arrival's deferred refit.
  await expect(page.locator('.zf-stage')).not.toHaveAttribute('data-arrival-motion');
  await page.evaluate(() => document.fonts.ready);
  const svg = page.locator('.zf-stage > svg');
  await expect(svg).toBeVisible();
  const box = async () => svg.getAttribute('viewBox').then((value) => value!.split(/\s+/).map(Number));
  const original = await box();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  const zoomed = await box();
  expect(zoomed[2]).toBeLessThan(original[2]);
  const bounds = (await svg.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width * 0.15, bounds.y + bounds.height * 0.15);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.35, bounds.y + bounds.height * 0.25, { steps: 6 });
  await page.mouse.up();
  const panned = await box();
  expect(panned.slice(0, 2)).not.toEqual(zoomed.slice(0, 2));
  const linked = page.locator('.zf-stage a[data-board="root.layers.checkout"]');
  const target = (await linked.boundingBox())!;
  const beforeLinkedPan = await box();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2 - 35, target.y + target.height / 2 - 25, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  expect((await box()).slice(0, 2)).not.toEqual(beforeLinkedPan.slice(0, 2));
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', 'root');
  await page.getByRole('button', { name: 'Overview (fit diagram)' }).click();
  (await box()).forEach((value, index) => expect(value).toBeCloseTo(original[index], 5));
});

test('zoom out reaches 10% with the diagram centered, then fits again', async ({ page }) => {
  await page.goto('/'); await previewReady(page);
  // Compare fit against settled geometry, after arrival's deferred refit.
  await expect(page.locator('.zf-stage')).not.toHaveAttribute('data-arrival-motion');
  await page.evaluate(() => document.fonts.ready);
  const svg = page.locator('.zf-stage > svg');
  await expect(svg).toBeVisible();
  const box = async () => (await svg.getAttribute('viewBox'))!.split(/\s+/).map(Number);
  const original = await box();
  const out = page.getByRole('button', { name: 'Zoom out' });
  const fit = page.getByRole('button', { name: 'Overview (fit diagram)' });

  await out.click();
  await expect(page.locator('.zf-zoom-controls span')).toHaveText('67%');
  await expect(fit).toBeEnabled();
  for (let i = 0; i < 5; i++) await out.click();
  await expect(page.locator('.zf-zoom-controls span')).toHaveText('10%');
  await expect(out).toBeDisabled();
  const zoomedOut = await box();
  expect(zoomedOut[2]).toBeCloseTo(original[2] * 10);
  expect(zoomedOut[0] + zoomedOut[2] / 2).toBeCloseTo(original[0] + original[2] / 2);
  expect(zoomedOut[1] + zoomedOut[3] / 2).toBeCloseTo(original[1] + original[3] / 2);

  await fit.click();
  await expect(page.locator('.zf-zoom-controls span')).toHaveText('Fitted');
  (await box()).forEach((value, index) => expect(value).toBeCloseTo(original[index], 5));
});

test('live edits keep the current view, while opening another diagram fits it', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.zf-stage > svg')).toBeVisible();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.locator('.zf-zoom-controls span')).toHaveText('150%');
  await source(page).press('ControlOrMeta+End');
  await source(page).press('Enter');
  await source(page).pressSequentially('Note: Keeps the view');
  await expect(page.locator('.zf-stage')).toContainText('Keeps the view');
  await expect(page.locator('.zf-zoom-controls span')).toHaveText('150%');
  await page.locator('#file').setInputFiles({ name: 'fresh.d2', mimeType: 'text/plain', buffer: Buffer.from('fresh: Fits again') });
  await expect(page.locator('.zf-stage')).toContainText('Fits again');
  await expect(page.locator('.zf-zoom-controls span')).toHaveText('Fitted');
});

test('keyboard board navigation retains focus and announces the new board', async ({ page }) => {
  await page.goto('/');
  const link = page.locator('.zf-stage a[data-board="root.layers.checkout"]');
  await link.focus();
  await link.press('Enter');
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', 'root.layers.checkout');
  await expect(page.locator('.zf-stage')).toBeFocused();
  await expect(page.locator('.zf-stage')).toHaveAttribute('aria-label', 'Checkout diagram');
  await expect(page.locator('#viewer .zf-visually-hidden')).toHaveText('Checkout board');
  await page.keyboard.press('Escape');
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', 'root');
  // Going up returns to the link that led down, not the stage.
  await expect(link).toBeFocused();
});

test('explicit reveal frames an offscreen shape with minimal pan and only zooms out when necessary', async ({ page }) => {
  await page.goto('/'); await previewReady(page);
  const svg = page.locator('.zf-stage > svg');
  const zoom = page.getByRole('button', { name: 'Zoom in', exact: true });
  await zoom.click(); await zoom.click();
  const before = await svg.getAttribute('viewBox');
  await selectSource(page, 'Receipt');
  expect(await svg.getAttribute('viewBox')).toBe(before);
  await page.locator('#reveal-source').click();
  await insideStage(page, '[data-shape-id="Receipt"]');
  expect((await svg.getAttribute('viewBox'))!.split(' ')[2]).toBe(before!.split(' ')[2]);
  for (let i = 0; i < 4; i++) await zoom.click();
  const width = Number((await svg.getAttribute('viewBox'))!.split(' ')[2]);
  await page.locator('#reveal-source').click();
  await insideStage(page, '[data-shape-id="Receipt"]');
  expect(Number((await svg.getAttribute('viewBox'))!.split(' ')[2])).toBeGreaterThan(width);
  const revealed = await svg.getAttribute('viewBox');
  await page.locator('#reveal-source').click();
  expect(await svg.getAttribute('viewBox')).toBe(revealed);
});

test('a large diagram is one Tab stop, arrow keys move spatially and focus stays visible', async ({ page }) => {
  await page.goto('/'); await previewReady(page);
  await source(page).fill(`direction: right\n${Array.from({ length: 30 }, (_, i) => `node${i}`).join(' -> ')}`);
  await expect(page.locator('[data-shape-id="node29"]')).toBeVisible(); await previewReady(page);
  for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  const stage = page.locator('.zf-stage');
  const zoomedWidth = (await stage.locator(':scope > svg').getAttribute('viewBox'))!.split(' ')[2];
  await stage.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-shape-id="node0"]')).toBeFocused();
  await insideStage(page, '[data-shape-id="node0"]');
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-shape-id="node1"]')).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.locator('[data-shape-id="node29"]')).toBeFocused();
  await insideStage(page, '[data-shape-id="node29"]');
  expect((await stage.locator(':scope > svg').getAttribute('viewBox'))!.split(' ')[2]).toBe(zoomedWidth);
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('[data-shape-id="node28"]')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(stage.locator('[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Zoom out', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('[data-shape-id="node29"]')).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  await expect(source(page)).toBeFocused();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('node0');
});

test.describe('touch and offline navigation', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  test('link cues stay legible and keyboard navigation works in the offline HTML', async ({ page, context }, info) => {
    await page.goto('/'); await previewReady(page);
    await expect(page.locator('.zf-pan-hint')).toBeVisible();
    await expect(page.locator('.zf-pan-hint')).toContainText('Pinch to zoom');
    await selectMenuOption(page, '#export-format', 'html');
    const pending = page.waitForEvent('download'); await downloadExport(page);
    const file = info.outputPath('touch-navigation.html'); await (await pending).saveAs(file);
    const offline = await context.newPage(); await context.setOffline(true);
    await offline.goto(pathToFileURL(file).href);
    for (const target of [page, offline]) {
      const badges = target.locator('.appendix-icon circle');
      expect(await badges.count()).toBeGreaterThan(0);
      for (const badge of await badges.all()) expect((await badge.boundingBox())!.width).toBeGreaterThanOrEqual(23.9);
      await expect(target.locator('.zf-pan-hint')).toBeVisible();
      const hit = target.locator('a[data-link-direction="child"] .zf-link-hit');
      expect((await hit.boundingBox())!.height).toBeGreaterThanOrEqual(43.9);
      await target.locator('.zf-stage').focus();
      await target.keyboard.press('Home');
      await expect(target.locator('.zf-stage [tabindex="0"]')).toHaveCount(1);
      await target.keyboard.press('Tab');
      await expect(target.getByRole('button', { name: 'Zoom out', exact: true })).toBeFocused();
      // The badge itself still opens the same board after resizing and zooming.
      await target.locator('a[data-link-direction="child"] .appendix-icon').click();
      await expect(target.locator('.zf-stage')).toHaveAttribute('data-board', 'root.layers.checkout');
    }
  });
});

test('reading source leaves the board and history alone; explicit reveal works on desktop and phone', async ({ page }) => {
  await page.goto('/'); await previewReady(page);
  const history = await page.evaluate(() => window.history.length);
  await cursorAt(page, 'step_2');
  await expect(page.locator('#reveal-source')).toBeEnabled();
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', 'root');
  expect(await page.evaluate(() => window.history.length)).toBe(history);
  await page.locator('#reveal-source').click();
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', 'root.layers.checkout.layers.charge');
  await expect(page.locator('.zf-source-selected')).toHaveAttribute('data-shape-id', 'step_2');
  await expect(page.locator('.zf-stage')).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#mobile-source').click();
  await cursorAt(page, 'Browse');
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', 'root.layers.checkout.layers.charge');
  await source(page).press('ControlOrMeta+Shift+Enter');
  await expect(page.locator('#preview-pane')).toBeVisible();
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', 'root');
  await expect(page.locator('.zf-source-selected')).toHaveAttribute('data-shape-id', 'Browse');
});

test('keyboard selects ordinary and linked shapes and recompiles retain the focused shape', async ({ page }) => {
  await page.goto('/'); await previewReady(page);
  await page.locator('#file').setInputFiles('fixtures/order.d2'); await previewReady(page);
  const browse = page.getByRole('button', { name: 'Select source for Browse', exact: true });
  await browse.focus(); await page.keyboard.press('Enter');
  await expect(source(page)).toBeFocused();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('Browse');
  await browse.focus(); await page.keyboard.press('Space');
  await expect(source(page)).toBeFocused();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('Browse');
  const checkout = page.getByRole('link', { name: 'Open checkout board', exact: true });
  await checkout.focus(); await page.keyboard.press('Alt+Enter');
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('Checkout');
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', 'root');
  const text = await source(page).innerText();
  await source(page).fill(`${text}\nnew: Added`);
  await checkout.focus();
  await expect(page.locator('.zf-stage [data-shape-id="new"]')).toBeVisible();
  await expect(checkout).toBeFocused();
  await source(page).fill(`${text}\nnew: Changed`);
  await browse.focus();
  await expect(page.locator('.zf-stage')).toContainText('Changed');
  await expect(browse).toBeFocused();
});

test('wheel units produce equivalent zoom and pinch-wheel remains anchored', async ({ page }) => {
  await page.goto('/'); await previewReady(page);
  const svg = page.locator('.zf-stage > svg');
  const wheel = (deltaY: number, deltaMode: number) => svg.dispatchEvent('wheel', { deltaY, deltaMode, clientX: 300, clientY: 300, bubbles: true, cancelable: true });
  await wheel(-48, 0);
  const pixels = await svg.getAttribute('viewBox');
  await page.getByRole('button', { name: 'Overview (fit diagram)', exact: true }).click();
  await wheel(-3, 1);
  expect(await svg.getAttribute('viewBox')).toBe(pixels);
  await page.getByRole('button', { name: 'Overview (fit diagram)', exact: true }).click();
  const height = await page.locator('.zf-stage').evaluate((el) => el.clientHeight);
  await wheel(-48 / height, 2);
  expect(await svg.getAttribute('viewBox')).toBe(pixels);
  await expect(svg).toHaveCSS('touch-action', 'none');
  await page.getByRole('button', { name: 'Overview (fit diagram)', exact: true }).click();
  await svg.dispatchEvent('wheel', { deltaY: -20, ctrlKey: true, clientX: 300, clientY: 300, bubbles: true, cancelable: true });
  await expect(page.locator('.zf-zoom-controls span')).toHaveText('122%');
});

test('pinching from Fit zooms the diagram using real touch input', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP supplies real multi-touch events in Chromium.');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/'); await previewReady(page);
  const stage = page.locator('.zf-stage');
  const bounds = (await stage.boundingBox())!;
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, x: x - 30, y }, { id: 2, x: x + 30, y }] });
  for (const distance of [40, 50, 60, 70]) {
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 1, x: x - distance, y }, { id: 2, x: x + distance, y }] });
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('.zf-zoom-controls span')).not.toHaveText('Fitted');
  const zoom = Number((await page.locator('.zf-zoom-controls span').innerText()).replace('%', ''));
  expect(zoom).toBeGreaterThan(150);
  await expect(stage).toHaveAttribute('data-board', 'root');
  await page.getByRole('button', { name: 'Overview (fit diagram)', exact: true }).click();
  await expect(page.locator('.zf-zoom-controls span')).toHaveText('Fitted');
});

for (const offline of [false, true]) test(`compact breadcrumbs retain every ancestor ${offline ? 'offline' : 'live'}`, async ({ page, context }, info) => {
  await stubAiStatus(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/'); await previewReady(page);
  const text = readFileSync('fixtures/lint/nested-navigation.d2', 'utf8').replace('Capture: {link: layers.charge}', 'Capture: {link: _}');
  await page.locator('#file').setInputFiles({ name: 'nested.d2', mimeType: 'text/plain', buffer: Buffer.from(text) });
  await previewReady(page);
  if (offline) {
    await selectMenuOption(page, '#export-format', 'html');
    const pending = page.waitForEvent('download');
    await downloadExport(page);
    const file = info.outputPath('compact-navigation.html');
    await (await pending).saveAs(file);
    await context.setOffline(true);
    await page.goto(pathToFileURL(file).href);
  }
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
  const initialHeight = (await crumbs.boundingBox())!.height;
  let id = 'root';
  for (const name of ['checkout', 'charge', 'capture']) {
    id += `.layers.${name}`;
    await page.locator(`.zf-stage a[data-board="${id}"]`).click();
    await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', id);
  }
  expect((await crumbs.boundingBox())!.height).toBe(initialHeight);
  await expect(crumbs.getByRole('button')).toHaveText(['Nested', '…', 'charge', 'Capture']);
  const earlier = crumbs.getByRole('button', { name: 'Earlier boards', exact: true });
  await earlier.click();
  const menu = crumbs.getByRole('group', { name: 'Earlier boards' });
  await expect(menu.getByRole('button', { name: 'checkout', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(earlier).toBeFocused();
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', id);
  await earlier.click();
  await page.keyboard.press('Enter');
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', 'root.layers.checkout');
  await page.goBack();
  await expect(page.locator('.zf-stage')).toHaveAttribute('data-board', id);
});

test('canvas guidance follows navigation, mouse, keyboard and zoom context', async ({ page }) => {
  await page.goto('/'); await previewReady(page);
  const hint = page.locator('.zf-pan-hint');
  await expect(hint).toHaveText('Click the arrow on Checkout to explore');
  await expect(page.locator('#workspace-view a[href="https://d2lang.com/tour/intro/"]')).toHaveCount(1);
  const browse = page.locator('.zf-stage [data-shape-id="Browse"]');
  await browse.hover();
  await expect(hint).toHaveText('Click to select · Double-click to rename · Drag onto a new parent to move this branch');
  await page.getByRole('link', { name: 'Open Checkout board', exact: true }).locator('.appendix-icon').click();
  await page.mouse.move(0, 0);
  await expect(hint).toHaveText('Click the arrow on Charge to explore');
  await page.locator('.zf-stage').focus();
  await page.keyboard.press('Home');
  await expect(hint).toContainText('Enter');
  await expect(hint).not.toContainText('Click');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(hint).toHaveText('⌘/Ctrl + drag to pan · Space + drag while zoomed · Scroll to zoom');
  await page.getByRole('button', { name: 'Overview (fit diagram)', exact: true }).click();
  await expect(hint).toHaveText('Click the arrow on Charge to explore');
});

test('appearance is separate from export and desktop canvas controls stay outside the diagram', async ({ page }) => {
  await page.goto('/');
  await previewReady(page);
  await expect(page.locator('#header-more-content')).toBeHidden();
  await selectMenuOption(page, '#theme', 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#header-more-content')).toBeHidden();
  const canvas = (await page.locator('.zf-stage').boundingBox())!;
  for (const selector of ['.zf-zoom-controls', '.zf-fullscreen-toggle']) {
    expect((await page.locator(selector).boundingBox())!.y).toBeGreaterThanOrEqual(canvas.y + canvas.height);
  }
  await page.locator('#header-more-toggle').click();
  await expect(page.locator('#header-more-content #theme')).toHaveCount(0);
});

test('an edge-clamped add handle leaves the selected shape clickable and returns after fitting', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/'); await previewReady(page);
  const stage = page.locator('#viewer .zf-stage');
  const browse = stage.locator('[data-shape-id="Browse"]');
  await browse.click();
  const add = page.getByRole('button', { name: 'Add next step after Browse', exact: true });
  await expect(add).toBeVisible();
  const shape = (await browse.boundingBox())!;
  const canvas = (await stage.boundingBox())!;
  const x = shape.x + shape.width / 2, y = shape.y + shape.height / 2;
  await page.mouse.move(x, y);
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.down();
  await page.mouse.move(canvas.x + canvas.width - 16, y, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('ControlOrMeta');
  await expect(add).toBeHidden();
  // The duplicate action remains available, and a real right-click reaches the shape.
  await expect(page.getByRole('button', { name: 'Add next step', exact: true })).toBeVisible();
  await browse.click({ button: 'right' });
  await expect(page.getByRole('menu', { name: 'Actions for Browse', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Overview (fit diagram)', exact: true }).click();
  await expect(add).toBeVisible();
  await add.click();
  await expect(page.getByRole('textbox', { name: 'Rename New step', exact: true })).toBeVisible();
});


test('shape menu groups actions and shows shortcut hints', { tag: '@visual' }, async ({ page, browserName }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stubAiStatus(page);
  await page.goto('/'); await previewReady(page);
  const browse = page.locator('#viewer [data-shape-id="Browse"]');
  const menu = page.getByRole('menu', { name: 'Actions for Browse', exact: true });
  for (const open of ['selection', 'context']) {
    await browse.click();
    if (open === 'selection') await page.getByRole('button', { name: 'More shape actions', exact: true }).click();
    else await browse.click({ button: 'right' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('separator')).toHaveCount(4);
    for (const [label, hint, keys] of [['Rename', 'F2', 'F2'], ['Ask AI…', 'A', 'A'], ['Hide from export', 'H', 'H'], ['Delete', 'Delete', 'Delete Backspace']]) {
      const action = menu.getByRole('menuitem', { name: label, exact: true });
      await expect(action).toHaveAttribute('aria-keyshortcuts', keys);
      await expect(action.locator('.menu-shortcut')).toHaveText(hint);
      await expect(action.locator('.menu-shortcut')).toBeVisible();
      await expect(action.locator('.menu-shortcut')).toHaveAttribute('aria-hidden', 'true');
    }
    const items = menu.getByRole('menuitem');
    await expect(items.last()).toHaveAccessibleName('Delete');
    await expect(menu.getByRole('menuitem', { name: 'Select in source', exact: true })).toHaveAttribute('data-menu-group', 'view');
    expect(await items.evaluateAll(items => items.every(item => item.querySelector('svg[aria-hidden="true"]')))).toBe(true);
    expect(await items.evaluateAll(items => items.map(item => item.getAttribute('data-menu-group')))).toEqual([
      'editing', 'editing', 'editing', 'editing', 'editing', 'boards', 'boards', 'ai', 'view', 'view', 'delete',
    ]);
    await page.keyboard.press('End');
    await expect(menu.getByRole('menuitem', { name: 'Delete', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Rename', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  }
  for (const label of ['Edit flow', 'Find in diagram', 'Walkthrough', 'Fullscreen', 'Export', 'Source']) {
    await expect(page.getByRole('button', { name: label, exact: true }).locator('svg[aria-hidden="true"]')).toHaveCount(1);
  }
  await expect(page.locator('.board-outline summary')).toHaveAccessibleName('Boards (3)');
  await expect(page.locator('.board-appearance .builder-appearance > summary')).toHaveAccessibleName('Style');
  for (const theme of ['light', 'dark'] as const) for (const width of [1440, 390]) {
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await expect(page.locator('.board-appearance summary .picker-chevron')).toBeVisible();
    await browse.click({ button: 'right' });
    const danger = await menu.getByRole('menuitem', { name: 'Delete', exact: true }).evaluate(item => getComputedStyle(item).color);
    expect(danger).not.toBe(await menu.getByRole('menuitem', { name: 'Rename', exact: true }).evaluate(item => getComputedStyle(item).color));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    if (comparesVisuals(browserName)) await expect(page).toHaveScreenshot(`shape-menu-${theme}-${width}.png`);
    await page.keyboard.press('Escape');
  }
});

test('touch shape menus omit visual shortcut hints', async ({ browser }) => {
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 844 } });
  try {
    const page = await context.newPage();
    await page.goto('/'); await previewReady(page);
    await page.locator('#viewer [data-shape-id="Browse"]').tap();
    await page.getByRole('button', { name: 'More shape actions', exact: true }).tap();
    const rename = page.getByRole('menuitem', { name: 'Rename', exact: true });
    await expect(rename).toHaveAttribute('aria-keyshortcuts', 'F2');
    await expect(rename.locator('.menu-shortcut')).toBeHidden();
  } finally { await context.close(); }
});
