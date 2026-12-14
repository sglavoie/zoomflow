import { expect, test } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { selectMenuOption, downloadExport, openDownloads } from './menu';
import { previewReady, board, drill, openFolder } from './helpers';
import { download } from './export-helpers';

test.use({ colorScheme: 'light', reducedMotion: 'reduce' });

test('exports the current board with or without its descendants and disables links outside the scope', async ({ page, context }, info) => {
  await page.goto('/');
  await board(page, 'root');
  await page.locator('#file').setInputFiles({ name: 'scoped.d2', mimeType: 'text/plain', buffer: Buffer.from(`
Checkout: {link: layers.checkout}
layers: {
  checkout: {
    Pay: {link: layers.pay}
    Home: {link: _}
    Sibling: {link: _.layers.sibling}
    File: {link: ./other.d2}
    layers: {pay: {Receipt}}
  }
  sibling: {Private sibling}
}
`) });
  await previewReady(page);
  await drill(page, 'root.layers.checkout');
  await openDownloads(page);
  await expect(page.locator('#export-scope-choice')).toHaveValue('branch');
  await expect(page.locator('#export-scope')).toHaveText('Checkout and sub-boards · 2 boards · Interactive HTML');
  await expect(page.locator('#export-format input[value="svg"]')).toBeHidden();
  const [preview] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Open preview' }).click()]);
  await board(preview, 'root.layers.checkout');
  await drill(preview, 'root.layers.checkout.layers.pay');
  await preview.close();

  const pending = page.waitForEvent('download');
  await downloadExport(page);
  const path = info.outputPath('branch.html');
  await (await pending).saveAs(path);
  const offline = await context.newPage();
  await context.setOffline(true);
  await offline.goto(pathToFileURL(path).href);
  await board(offline, 'root.layers.checkout');
  for (const name of ['Home', 'Sibling', 'File']) {
    const indicator = offline.getByRole('link', { name: `${name}: Outside export scope` });
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveAttribute('aria-disabled', 'true');
    await expect(indicator).not.toHaveAttribute('href');
    await expect(indicator).not.toHaveAttribute('xlink:href');
    await indicator.dispatchEvent('click');
  }
  const embedded = await offline.locator('#zoomflow-data').textContent();
  expect(JSON.parse(embedded!).map((item: { id: string }) => item.id)).toEqual(['root.layers.checkout', 'root.layers.checkout.layers.pay']);
  await drill(offline, 'root.layers.checkout.layers.pay');
  await offline.keyboard.press('Escape');
  await board(offline, 'root.layers.checkout');
  await offline.keyboard.press('Escape');
  await board(offline, 'root.layers.checkout');
  await context.setOffline(false);

  await openDownloads(page);
  await page.selectOption('#export-scope-choice', 'board');
  await expect(page.locator('#export-format input[value="html"]')).toBeChecked();
  await expect(page.locator('#export-format input[value="zip"]')).toBeHidden();
  const [single] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Open preview' }).click()]);
  await board(single, 'root.layers.checkout');
  await expect(single.getByRole('link', { name: 'Pay: Outside export scope' })).toHaveAttribute('aria-disabled', 'true');
  await expect(single.locator('.zf-stage a[href]')).toHaveCount(0);
  await single.close();

  const zip = await download(page, 'zip', info, 'branch');
  const entries = (await readFile(zip)).toString('latin1');
  expect(entries).toContain('checkout.svg');
  expect(entries).toContain('checkout/pay.svg');
  expect(entries).not.toMatch(/root\.svg|sibling\.svg/);
});

test('opens a single HTML file offline and drills every level with history and backlinks', async ({ page, context }, info) => {
  await page.goto('/');
  await board(page, 'root');
  // This fixture includes ancestor and external links; the introductory example uses breadcrumbs.
  await page.locator('#file').setInputFiles('fixtures/order.d2'); await previewReady(page);
  const path = await download(page, 'html', info);
  const html = await readFile(path, 'utf8');
  expect(html).not.toMatch(/<script[^>]+src=|d2\.wasm/);
  // Boards share one font subset per face instead of embedding their own.
  expect(html.match(/@font-face/g)).toHaveLength(2);
  expect(html).toContain('@font-face{font-family:zf-font-bold;');
  await page.goto('about:blank');
  const network: string[] = [];
  context.on('request', (request) => { if (/^https?:/.test(request.url())) network.push(request.url()); });
  await context.route(/^https?:/, (route) => route.abort());
  await context.setOffline(true);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(pathToFileURL(path).href);
  await board(page, 'root');
  await expect(page.locator('.zf-stage')).toContainText('Browse');
  await drill(page, 'root.layers.checkout');
  await drill(page, 'root.layers.checkout.layers.charge');
  await expect(page.locator('.zf-stage')).toContainText('Capture');
  const font = await page.locator('.zf-stage text').first().evaluate(async (text) => {
    await document.fonts.ready;
    return { family: getComputedStyle(text).fontFamily.replace(/"/g, ''), loaded: document.fonts.check(`16px ${getComputedStyle(text).fontFamily}`, text.textContent!) };
  });
  expect(font).toEqual({ family: 'zf-font-bold', loaded: true });
  const colors = await page.locator('.zf-stage').evaluate((stage) => ({
    stage: getComputedStyle(stage).backgroundColor,
    board: getComputedStyle(stage.querySelector('svg svg > rect')!).fill,
    alignment: stage.querySelector('svg')!.getAttribute('preserveAspectRatio'),
  }));
  expect(colors.stage).toBe(colors.board);
  expect(colors.alignment).toBe('xMidYMid meet');
  await page.reload();
  await board(page, 'root.layers.checkout.layers.charge');
  await page.keyboard.press('Escape');
  await board(page, 'root.layers.checkout');
  await page.goBack();
  await board(page, 'root.layers.checkout.layers.charge');
  await page.goForward();
  await board(page, 'root.layers.checkout');
  await drill(page, 'root');
  await drill(page, 'root.layers.checkout');
  await drill(page, 'root.layers.checkout.layers.charge');
  await page.getByRole('button', { name: 'Order', exact: true }).first().click();
  await board(page, 'root');
  await expect(page.locator('a[href="https://d2lang.com/tour/intro/"]')).toHaveAttribute('target', '_blank');
  expect(network).toEqual([]);
  expect(errors).toEqual([]);
});

test('HTML export follows its reader\'s color scheme and shares viewer controls', async ({ page, context }, info) => {
  await page.goto('/');
  await board(page, 'root');
  await selectMenuOption(page, '#theme', 'dark');
  const path = await download(page, 'html', info);
  const offline = await context.newPage();
  await offline.emulateMedia({ colorScheme: 'light' });
  await offline.goto(pathToFileURL(path).href);
  await board(offline, 'root');
  const background = () => offline.locator('body').evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(await background()).toBe('rgb(244, 246, 249)');
  await offline.emulateMedia({ colorScheme: 'dark' });
  expect(await background()).toBe('rgb(18, 21, 30)');
  const canvas = (await offline.locator('.zf-stage').boundingBox())!;
  expect((await offline.locator('.zf-zoom-controls').boundingBox())!.y).toBeGreaterThanOrEqual(canvas.y + canvas.height);
  expect(await offline.locator('.zf-visually-hidden').evaluate((node) => ({
    width: getComputedStyle(node).width, height: getComputedStyle(node).height,
    overflow: getComputedStyle(node).overflow,
  }))).toEqual({ width: '1px', height: '1px', overflow: 'hidden' });
});

test('exports cyclic links and collapses breadcrumb loops offline', async ({ page, context }, info) => {
  await page.goto('/');
  await board(page, 'root');
  await page.locator('#file').setInputFiles('fixtures/cycle.d2');
  await expect(page.locator('#filename')).toHaveText('cycle.d2');
  await expect(page.locator('#viewer')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.zf-stage a[data-board="root.layers.A"]')).toBeVisible();
  const path = await download(page, 'html', info);
  await context.setOffline(true);
  await page.goto(pathToFileURL(path).href);
  await drill(page, 'root.layers.A');
  await drill(page, 'root.layers.B');
  await expect(page.getByRole('navigation').getByRole('button')).toHaveText(['Cycle', 'A', 'B']);
  await drill(page, 'root.layers.A');
  await expect(page.getByRole('navigation').getByRole('button')).toHaveText(['Cycle', 'A']);
  await page.reload();
  await board(page, 'root.layers.A');
  await expect(page.getByRole('navigation').getByRole('button')).toHaveText(['Cycle', 'A']);
  await page.goBack();
  await board(page, 'root.layers.B');
  await expect(page.getByRole('navigation').getByRole('button')).toHaveText(['Cycle', 'A', 'B']);
  await page.goForward();
  await board(page, 'root.layers.A');
  await expect(page.getByRole('navigation').getByRole('button')).toHaveText(['Cycle', 'A']);
  await page.keyboard.press('Backspace');
  await board(page, 'root');
  await expect(page.getByRole('navigation').getByRole('button')).toHaveText(['Cycle']);
});

test('exported HTML retains keyboard focus during drill-down', async ({ page, context }, info) => {
  await page.goto('/');
  await expect(page.locator('#export')).toBeEnabled();
  await selectMenuOption(page, '#export-format', 'html');
  const [download] = await Promise.all([page.waitForEvent('download'), downloadExport(page)]);
  const path = info.outputPath(download.suggestedFilename());
  await download.saveAs(path);
  const offline = await context.newPage();
  await offline.goto(pathToFileURL(path).href);
  const svg = offline.locator('.zf-stage > svg');
  const initialWidth = Number((await svg.getAttribute('viewBox'))!.split(/\s+/)[2]);
  await offline.getByRole('button', { name: 'Zoom in' }).click();
  expect(Number((await svg.getAttribute('viewBox'))!.split(/\s+/)[2])).toBeLessThan(initialWidth);
  await offline.getByRole('button', { name: 'Zoom out' }).click();
  await offline.getByRole('button', { name: 'Zoom out' }).click();
  await expect(offline.locator('.zf-zoom-controls span')).toHaveText('67%');
  await offline.getByRole('button', { name: 'Overview (fit diagram)' }).click();
  const link = offline.locator('.zf-stage a[data-board="root.layers.checkout"]');
  // A board link's address is the board's route, so a new tab or a copied link opens that board.
  const href = (await link.getAttribute('href'))!;
  expect(href).toMatch(/^#\//);
  await link.focus();
  await link.press('Enter');
  await expect(offline.locator('.zf-stage')).toHaveAttribute('data-board', 'root.layers.checkout');
  await expect(offline.locator('.zf-stage')).toBeFocused();
  await expect(offline.locator('.zf-visually-hidden')).toHaveText('Checkout board');
  const copied = await context.newPage();
  await copied.goto(pathToFileURL(path).href + href);
  await expect(copied.locator('.zf-stage')).toHaveAttribute('data-board', 'root.layers.checkout');
});

test('exported HTML returns keyboard focus to the link it came from when going up', async ({ page, context }, info) => {
  await page.goto('/');
  await board(page, 'root');
  const path = await download(page, 'html', info);
  const offline = await context.newPage();
  await offline.goto(pathToFileURL(path).href);
  await board(offline, 'root');
  const stage = offline.locator('.zf-stage');
  const checkout = offline.locator('.zf-stage a[data-board="root.layers.checkout"]');
  await checkout.focus();
  await checkout.press('Enter');
  await board(offline, 'root.layers.checkout');
  const charge = offline.locator('.zf-stage a[data-board="root.layers.checkout.layers.charge"]');
  await charge.focus();
  await charge.press('Enter');
  await board(offline, 'root.layers.checkout.layers.charge');
  await expect(stage).toBeFocused();
  // A held key repeats: only the first press goes up.
  const repeated = await offline.evaluate(() => {
    const event = new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true, cancelable: true });
    document.activeElement!.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(repeated).toBe(false);
  await board(offline, 'root.layers.checkout.layers.charge');
  await offline.keyboard.press('Escape');
  await board(offline, 'root.layers.checkout');
  await expect(charge).toBeFocused();
  await offline.keyboard.press('Backspace');
  await board(offline, 'root');
  await expect(checkout).toBeFocused();
  // A breadcrumb to an ancestor does the same, even across two levels.
  await checkout.press('Enter');
  await board(offline, 'root.layers.checkout');
  await charge.focus();
  await charge.press('Enter');
  await board(offline, 'root.layers.checkout.layers.charge');
  await offline.locator('.zf-breadcrumbs').getByRole('button').first().press('Enter');
  await board(offline, 'root');
  await expect(checkout).toBeFocused();
  // The focused link is revealed inside the visible canvas.
  const bounds = (await checkout.boundingBox())!;
  const canvas = (await stage.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(canvas.x - 1);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(canvas.x + canvas.width + 1);
});

test('exported HTML restyles its canvas and link badges when the reader switches color scheme', async ({ page, context }, info) => {
  await page.goto('/');
  await board(page, 'root');
  const path = await download(page, 'html', info);
  const offline = await context.newPage();
  await offline.emulateMedia({ colorScheme: 'light' });
  await offline.goto(pathToFileURL(path).href);
  await board(offline, 'root');
  const colors = () => offline.locator('.zf-stage').evaluate((stage) => ({
    stage: getComputedStyle(stage).backgroundColor,
    board: getComputedStyle(stage.querySelector('svg svg > rect')!).fill,
    badge: getComputedStyle(stage.querySelector('.appendix-icon circle')!).fill,
    ink: getComputedStyle(stage.querySelector('.appendix-icon circle')!).stroke,
  }));
  const light = await colors();
  expect(light.stage).toBe(light.board);
  expect([light.badge, light.ink]).toEqual(['rgb(255, 255, 255)', 'rgb(121, 104, 170)']);
  await offline.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(async () => (await colors()).stage).not.toBe(light.stage);
  const dark = await colors();
  expect(dark.stage).toBe(dark.board);
  expect([dark.badge, dark.ink]).toEqual(['rgb(26, 32, 44)', 'rgb(173, 154, 217)']);
  await offline.emulateMedia({ colorScheme: 'light' });
  await expect.poll(colors).toEqual(light);
});

test('interactive HTML uses the document title unless the export name or display title is edited', async ({ page }, info) => {
  await page.goto('/'); await previewReady(page);
  const html = await readFile(await download(page, 'html', info), 'utf8');
  expect(html).toContain('<title>Order flow</title>');
  expect(html).toContain('<header><h1>Order flow</h1></header>');
  await openDownloads(page);
  await page.locator('#export-name').fill('Review plan');
  await page.locator('#export-name').press('Enter');
  await expect(page.locator('#document-title')).toHaveText('Review plan');
  await expect(page.locator('.zf-breadcrumbs button')).toHaveText(['Review plan']);
  const renamed = await readFile(await download(page, 'html', info), 'utf8');
  expect(renamed).toContain('<title>Review plan</title>');
  await openDownloads(page);
  await page.locator('.export-presentation > summary').click();
  await page.locator('#export-title').fill('Explicit review');
  const titled = await readFile(await download(page, 'html', info), 'utf8');
  expect(titled).toContain('<title>Explicit review</title>');
});

test('single-board HTML embeds Geist for shell glyphs absent from the diagram', async ({ page, context }, info) => {
  await page.goto('/'); await previewReady(page);
  await page.locator('#file').setInputFiles({ name: 'one.d2', mimeType: 'text/plain', buffer: Buffer.from('a: A') });
  await previewReady(page);
  const title = 'Café Zèbre — Łódź';
  const subtitle = 'Résumé: façade, 0123456789';
  await selectMenuOption(page, '#export-format', 'html');
  await page.locator('.export-presentation > summary').click();
  await page.locator('#export-title').fill(title);
  await page.locator('#export-subtitle').fill(subtitle);
  const expected = await page.evaluate(async ({ title, subtitle }) => {
    const canvas = document.createElement('canvas').getContext('2d')!;
    // D2 subsets omit kerning tables; compare individual glyph advances (also in WebKit).
    const width = async (text: string, weight: number) => {
      await document.fonts.load(`${weight} 20px Geist`, text);
      canvas.font = `${weight} 20px Geist`;
      return Array.from(text, (char) => canvas.measureText(char).width);
    };
    return [await width(title, 700), await width(subtitle, 400)];
  }, { title, subtitle });
  const path = await download(page, 'html', info);
  const html = await readFile(path, 'utf8');
  // Small shared subsets, with no duplicate or full TTF font payload for the shell.
  const fonts = [...html.matchAll(/data:application\/font-woff;base64,([\w+/=]+)/g)].map((match) => match[1]);
  expect(fonts).toHaveLength(2);
  expect(fonts.reduce((size, data) => size + data.length, 0)).toBeLessThan(60_000);
  await context.setOffline(true);
  await page.goto(pathToFileURL(path).href);
  await board(page, 'root');
  await expect(page.locator('h1')).toHaveText(title);
  const actual = await page.evaluate(async ({ title, subtitle }) => {
    const canvas = document.createElement('canvas').getContext('2d')!;
    // D2 subsets omit kerning tables; compare individual glyph advances (also in WebKit).
    const width = async (text: string, family: string) => {
      await document.fonts.load(`20px ${family}`, text);
      canvas.font = `20px ${family}`;
      return Array.from(text, (char) => canvas.measureText(char).width);
    };
    return { family: getComputedStyle(document.body).fontFamily,
      widths: [await width(title, 'zf-font-bold'), await width(subtitle, 'zf-font-regular')] };
  }, { title, subtitle });
  expect(actual.family).toContain('zf-font-regular');
  actual.widths.forEach((widths, i) => widths.forEach((width, j) => expect(width).toBeCloseTo(expected[i][j], 1)));
});

test('exports a folder project as one offline atlas and links file SVGs in the ZIP', async ({ page, context }, info) => {
  await page.goto('/');
  await openFolder(page, fileURLToPath(new URL('../../fixtures/atlas', import.meta.url)));
  await expect(page.locator('#filename')).toHaveAttribute('title', 'atlas/index.d2');
  await previewReady(page);
  await selectMenuOption(page, '#export-format', 'atlas');
  await expect(page.locator('#export-scope')).toHaveText('This file and every file it links to · Interactive atlas HTML');
  const pending = page.waitForEvent('download');
  await downloadExport(page);
  const result = await pending;
  expect(result.suggestedFilename()).toBe('index-atlas.html');
  const path = info.outputPath(result.suggestedFilename());
  await result.saveAs(path);
  await expect(page.locator('#export')).toBeEnabled();
  const html = await readFile(path, 'utf8');
  // Every file the home board reaches, and none it does not.
  for (const file of ['health.d2', 'work%2Findex.d2', 'projects%2Fzoomflow.d2']) expect(html).toContain(`#/@file/${file}`);
  expect(html).not.toContain('broken');

  // ZIP entry names are stored as plain text; core tests cover the rewritten links.
  const zip = (await readFile(await download(page, 'zip', info, 'project'))).toString('latin1');
  for (const file of ['root.svg', '@files/health.d2/root.svg', '@files/work/index.d2/root.svg', '@files/projects/zoomflow.d2/Viewer.svg']) expect(zip).toContain(file);

  await context.setOffline(true);
  const offline = await context.newPage();
  await offline.goto(pathToFileURL(path).href);
  const stage = offline.locator('.zf-stage');
  const crumbs = offline.locator('.zf-breadcrumbs button');
  await expect(stage).toHaveAttribute('data-file', 'index.d2');
  await offline.locator('.zf-stage a[data-file="./work/index.d2"]').click();
  await expect(stage).toHaveAttribute('data-file', 'work/index.d2');
  expect(await offline.evaluate(() => location.hash)).toBe('#/@file/work%2Findex.d2');
  await expect(crumbs).toHaveText(['index', 'Index']);
  // The fragment opens the linked file's board.
  await offline.locator('.zf-stage a[data-file="../projects/zoomflow.d2#/Viewer"]').click();
  await expect(stage).toHaveAttribute('data-file', 'projects/zoomflow.d2');
  await expect(stage).toHaveAttribute('data-board', 'root.layers.Viewer');
  await expect(crumbs).toHaveText(['index', '…', 'work/index', 'Zoomflow', 'Viewer']);
  // Back moves across files; a reload keeps the place and its trail.
  await offline.goBack();
  await expect(stage).toHaveAttribute('data-file', 'work/index.d2');
  await offline.reload();
  await expect(stage).toHaveAttribute('data-file', 'work/index.d2');
  await expect(crumbs).toHaveText(['index', 'Index']);
  await stage.focus();
  await offline.keyboard.press('Escape');
  await expect(stage).toHaveAttribute('data-file', 'index.d2');
  await expect(crumbs).toHaveText(['Index']);
});

test('grows the shape frame in exported HTML', async ({ page, context }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await board(page, 'root');
  const path = await download(page, 'html', info);
  await page.addInitScript(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args: Parameters<typeof animate>) {
      const animation = animate.apply(this, args);
      if (this.parentElement?.classList.contains('zf-stage')) { animation.pause(); animation.currentTime = 0; }
      return animation;
    };
  });
  await context.setOffline(true);
  await page.goto(pathToFileURL(path).href);
  await board(page, 'root');
  const stage = page.locator('.zf-stage');
  const shape = await stage.locator('a[data-board="root.layers.checkout"]').evaluate(link => {
    const shape = link.querySelector('[data-shape-id]')!.getBoundingClientRect().toJSON();
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    return shape;
  });
  await expect(stage).toHaveAttribute('data-transition', 'in');
  const frame = stage.locator('.zf-board-frame');
  await expect(frame).toHaveAttribute('aria-hidden', 'true');
  const start = (await frame.boundingBox())!;
  for (const key of ['x', 'y', 'width', 'height'] as const) expect(start[key]).toBeCloseTo(shape[key], 0);
  await stage.evaluate(stage => {
    for (const animation of stage.getAnimations({ subtree: true })) animation.currentTime = 260;
  });
  const middle = (await frame.boundingBox())!;
  expect(middle.width).toBeGreaterThan(start.width);
  expect(middle.height).toBeGreaterThan(start.height);
  await stage.evaluate(stage => {
    for (const animation of stage.getAnimations({ subtree: true })) animation.finish();
  });
  await expect(frame).toHaveCount(0);
  await expect(stage).toHaveAttribute('data-board', 'root.layers.checkout');
  await page.goBack();
  await expect(stage).toHaveAttribute('data-transition', 'out');
  await expect(frame).toHaveCount(1);
  await stage.dispatchEvent('wheel', { deltaY: 1 });
  await expect(stage.locator('.zf-board-frame, .zf-board-snapshot')).toHaveCount(0);
  await expect(stage.locator(':scope > svg')).toHaveCSS('transform', 'none');
});
