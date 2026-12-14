// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportAtlasHtml } from '@zoomflow/core';
import { offlineViewerScript, prepareExportSvg, rasterSize } from '../src/export';

const root = (attributes: string) =>
  new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg" ${attributes}/>`, 'image/svg+xml').documentElement;

describe('rasterSize', () => {
  it('keeps the native viewBox size, rounded up, within canvas limits', () => {
    expect(rasterSize(root('viewBox="-10 -10 800.4 600"'))).toMatchObject({ width: 801, height: 600 });
    expect(rasterSize(root('width="120" height="80"'))).toMatchObject({ width: 120, height: 80, native: [120, 80] });
  });

  it('scales a side beyond 16384 pixels down, keeping the aspect ratio', () => {
    expect(rasterSize(root('viewBox="0 0 40000 1000"'))).toMatchObject({ width: 16384, height: 409 });
    expect(rasterSize(root('viewBox="0 0 500 32768"'))).toMatchObject({ width: 250, height: 16384 });
  });

  it('scales a large area down to 64 megapixels', () => {
    const { width, height } = rasterSize(root('viewBox="0 0 16000 16000"'));
    expect(width).toBe(height);
    expect(width * height).toBeLessThanOrEqual(64_000_000);
    expect(width).toBe(8000);
  });

  it('names a missing or invalid viewBox instead of a size limit', () => {
    for (const attributes of ['', 'viewBox="0 0 0 10"', 'viewBox="0 0 abc 10"', 'viewBox="0 0"', 'width="100%" height="auto"']) {
      expect(() => rasterSize(root(attributes))).toThrow('Diagram has no valid size: its SVG viewBox is missing or invalid.');
    }
  });
});

describe('prepareExportSvg', () => {
  it('omits navigation glyphs from static images while preserving shapes, hyperlinks and tooltips', async () => {
    const input = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">
      <a href="https://example.com"><g><rect width="100" height="50"/><text>Node</text></g>
        <g class="appendix-icon"><circle r="12"/></g></a>
      <g class="appendix-icon"><path d="M0 0L10 10"/></g>
      <g class="appendix-icon"><title>Helpful tooltip</title><circle r="12"/></g>
    </svg>`;
    const prepared = await prepareExportSvg(input);
    const root = new DOMParser().parseFromString(prepared.svg, 'image/svg+xml');
    expect(root.querySelectorAll('.appendix-icon')).toHaveLength(1);
    expect(root.querySelector('.appendix-icon title')!.textContent).toBe('Helpful tooltip');
    expect(root.querySelector('a')!.getAttribute('href')).toBe('https://example.com');
    expect(root.querySelector('text')!.textContent).toBe('Node');
    const interactive = await prepareExportSvg(input, undefined, { interactive: true });
    expect(new DOMParser().parseFromString(interactive.svg, 'image/svg+xml').querySelectorAll('.appendix-icon')).toHaveLength(3);
  });

  it('rewrites each CSS url once, keeping `$` patterns and escaping quotes', async () => {
    const inner = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E';
    const { svg } = await prepareExportSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>.a{fill:url('${inner}')} .b{fill:url(data:image/png;base64,QUJD$&amp;)} .c{fill:url(#g)} .d{fill:url(#g)}</style></svg>`);
    const style = new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('style')!.textContent;
    expect(style).toBe(`.a{fill:url("${inner.replaceAll('"', '\\"')}")} .b{fill:url("data:image/png;base64,QUJD$&")} .c{fill:url("#g")} .d{fill:url("#g")}`);
  });
});

describe('offline atlas runtime', () => {
  const shape = (label: string, href = '') => `<g class="${btoa(label)}">${href ? `<a href="${href}">` : ''}<rect width="10" height="10"/><text>${label}</text>${href ? '</a>' : ''}</g>`;
  const svg = (...shapes: [string, string?][]) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${shapes.map(([label, href]) => shape(label, href)).join('')}</svg>`;
  const board = (id: string, name: string, hash: string, content: string, parent?: string) =>
    ({ id, name, hash, parent, path: `${id}.svg`, empty: false, svg: content });
  const documents = () => [
    { path: 'index.d2', name: 'index', boards: [board('root', 'Root', '#/', svg(['Health', './health.d2'], ['Lost', './lost.d2']))] },
    { path: 'health.d2', name: 'health', boards: [board('root', 'Root', '#/', svg(['Sleep', 'root.layers.Sleep'])),
      board('root.layers.Sleep', 'Sleep', '#/Sleep', svg(['Plan', './work/plan.d2#/Q 1']), 'root')] },
    { path: 'work/plan.d2', name: 'work/plan', boards: [board('root', 'Root', '#/', svg(['Up', '../health.d2'])),
      board('root.layers.Q 1', 'Q 1', '#/Q%201', svg(['Goal']), 'root')] },
  ];
  const stage = () => document.querySelector<HTMLElement>('.zf-stage')!;
  const crumbs = () => [...document.querySelectorAll('.zf-breadcrumbs button')].map((button) => button.textContent);
  const link = (file: string) => stage().querySelector<SVGAElement>(`a[data-file="${file}"]`)!;
  const pressEscape = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));

  beforeEach(() => {
    // happy-dom measures detached SVGs; without client rects, links get no badges to lay out.
    vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([] as unknown as DOMRectList);
  });

  function load(hash = '', files = documents()) {
    history.replaceState(null, '', `/${hash}`);
    const html = exportAtlasHtml(files, { title: 'Life', script: offlineViewerScript(), style: '' });
    const body = new DOMParser().parseFromString(html, 'text/html').body;
    const script = body.querySelector('script:not([type])')!;
    script.remove();
    document.body.replaceWith(document.importNode(body, true));
    new Function(script.textContent!)();
  }

  it('lists the bundled elements that link to a board and opens each one, marked, in its own file', () => {
    const files = documents();
    Object.assign(files[1].boards[0], { references: [{ id: 'Sleep', label: 'Sleep', hash: '#/Sleep' }] });
    Object.assign(files[1].boards[1], { searchShapes: [{ id: 'Plan', label: 'Plan' }],
      references: [{ id: 'Plan', label: 'Plan', path: 'work/plan.d2', hash: '#/Q%201' }, { id: 'Plan', label: 'Plan', path: 'lost.d2', hash: '#/' }] });
    load('#/@file/work%2Fplan.d2/Q%201', files);
    const toggle = document.querySelector<HTMLButtonElement>('.zf-backlinks-toggle')!;
    const items = () => [...document.querySelectorAll<HTMLButtonElement>('.zf-backlinks-panel li button')];
    expect(toggle.textContent).toBe('1 backlink');
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(items().map((item) => item.textContent)).toEqual(['Planhealth › Sleep · health.d2']);
    items()[0].click();
    expect([stage().dataset.file, stage().dataset.board]).toEqual(['health.d2', 'root.layers.Sleep']);
    expect(stage().querySelector('.zf-backlink-arrival')?.getAttribute('data-shape-id')).toBe('Plan');
    // The earlier file sits in the collapsed crumb's menu.
    expect(crumbs()).toEqual(['index', '…', 'work/plan', 'health', 'Sleep']);
    // Within a file, the origin names no file.
    toggle.click();
    expect(items().map((item) => item.textContent)).toEqual(['Sleephealth']);
    // Escape in the open list closes it rather than leave the board.
    document.querySelector<HTMLElement>('.zf-backlinks-panel')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(stage().dataset.board).toBe('root.layers.Sleep');
    pressEscape();
    expect(stage().dataset.board).toBe('root');
    expect(toggle.textContent).toBe('No backlinks');
  });

  it('follows file links between embedded files with breadcrumbs across them', () => {
    load();
    expect(stage().dataset.file).toBe('index.d2');
    expect(link('./health.d2').getAttribute('href')).toBe('#/@file/health.d2');
    // A file the atlas does not hold stays, marked missing.
    expect(link('./lost.d2').hasAttribute('data-missing')).toBe(true);
    link('./lost.d2').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('Missing file: lost');

    link('./health.d2').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect([stage().dataset.file, stage().dataset.board, location.hash]).toEqual(['health.d2', 'root', '#/@file/health.d2']);
    expect(crumbs()).toEqual(['index', 'health']);
    stage().querySelector('a[data-board="root.layers.Sleep"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // The fragment names its board as written.
    expect(link('./work/plan.d2#/Q 1').getAttribute('href')).toBe('#/@file/work%2Fplan.d2/Q%201');
    link('./work/plan.d2#/Q 1').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect([stage().dataset.file, stage().dataset.board]).toEqual(['work/plan.d2', 'root.layers.Q 1']);
    // More than three crumbs fold the middle ones into a menu, as in the live viewer.
    expect(crumbs()).toEqual(['index', '…', 'health', 'work/plan', 'Q 1']);

    // Escape climbs this file's boards, then returns to the file and board that opened it.
    pressEscape();
    expect([stage().dataset.file, stage().dataset.board]).toEqual(['work/plan.d2', 'root']);
    pressEscape();
    expect([stage().dataset.file, stage().dataset.board]).toEqual(['health.d2', 'root.layers.Sleep']);
    expect(crumbs()).toEqual(['index', 'health', 'Sleep']);
    (document.querySelector('.zf-breadcrumbs button') as HTMLButtonElement).click();
    expect([stage().dataset.file, location.hash]).toEqual(['index.d2', '#/']);
    expect(crumbs()).toEqual(['index']);
  });

  it('lets a middle click open a link that has a route in a new tab, but not one with nowhere to go', () => {
    load();
    const middle = (target: Element) => !target.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    expect(middle(link('./health.d2'))).toBe(false);
    expect(middle(link('./lost.d2'))).toBe(true);
    expect(stage().dataset.file).toBe('index.d2');
  });

  it('lets a Ctrl, Cmd or Shift click open a link that has a route in a new tab or window, but not one with nowhere to go', () => {
    load();
    const click = (target: Element, modifier: string) => !target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, [modifier]: true }));
    for (const modifier of ['ctrlKey', 'metaKey', 'shiftKey']) {
      expect(click(link('./health.d2'), modifier)).toBe(false);
      expect(click(link('./lost.d2'), modifier)).toBe(true);
    }
    expect(stage().dataset.file).toBe('index.d2');
  });

  it('follows file links into build and hidden folders the export holds, as the CLI bundles them', () => {
    load('', [{ path: 'index.d2', name: 'index', boards: [board('root', 'Root', '#/', svg(['Built', './dist/out.d2']))] },
      { path: 'dist/out.d2', name: 'dist/out', boards: [board('root', 'Root', '#/', svg(['Done']))] }]);
    expect(link('./dist/out.d2').hasAttribute('data-missing')).toBe(false);
    link('./dist/out.d2').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(stage().dataset.file).toBe('dist/out.d2');
  });

  it('opens atlas files whose names contain hashes, including a board fragment', () => {
    load('', [{ path: 'index.d2', name: 'index', boards: [board('root', 'Root', '#/', svg(['Guide', './C# guide.d2#/Notes.d2']))] },
      { path: 'C# guide.d2', name: 'C# guide', boards: [board('root', 'Root', '#/', svg(['Home'])),
        board('root.layers.Notes.d2', 'Notes.d2', '#/Notes.d2', svg(['Notes']), 'root')] }]);
    const guide = link('./C# guide.d2#/Notes.d2');
    expect(guide).not.toBeNull();
    expect(guide.getAttribute('href')).toBe('#/@file/C%23%20guide.d2/Notes.d2');
    guide.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect([stage().dataset.file, stage().dataset.board]).toEqual(['C# guide.d2', 'root.layers.Notes.d2']);
    pressEscape();
    pressEscape();
    expect(stage().dataset.file).toBe('index.d2');
  });

  it('opens a file route directly, falling back to the nearest board and leading home', () => {
    load('#/@file/work%2Fplan.d2/Q%201/Gone');
    expect([stage().dataset.file, stage().dataset.board]).toEqual(['work/plan.d2', 'root.layers.Q 1']);
    expect(document.querySelector('[role="status"]')!.textContent).toBe('Board "Q 1/Gone" not found; showing Q 1');
    expect(crumbs()).toEqual(['index', 'work/plan', 'Q 1']);
    pressEscape();
    pressEscape();
    expect(stage().dataset.file).toBe('index.d2');

    load('#/@file/nowhere.d2');
    expect([stage().dataset.file, stage().dataset.board]).toEqual(['index.d2', 'root']);
    expect(document.querySelector('[role="status"]')!.textContent).toBe('Missing file: nowhere.d2; showing index');
  });

  it('opens each file fitted and restores its own view on return, though their boards share IDs', () => {
    load();
    const amount = () => document.querySelector('.zf-zoom-controls span')!.textContent;
    const zoomIn = () => document.querySelector<HTMLButtonElement>('.zf-zoom-controls button[aria-label="Zoom in"]')!.click();
    zoomIn();
    expect(amount()).toBe('150%');
    link('./health.d2').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect([stage().dataset.file, stage().dataset.board]).toEqual(['health.d2', 'root']);
    expect(amount()).toBe('Fitted');
    zoomIn();
    zoomIn();
    expect(amount()).toBe('225%');
    pressEscape();
    expect(stage().dataset.file).toBe('index.d2');
    expect(amount()).toBe('150%');
  });

  it('keeps Backspace from going back in history on the top board', () => {
    // Runtimes loaded by earlier tests still listen on window, so press only this one's handler.
    const listen = vi.spyOn(window, 'addEventListener');
    load();
    const handler = listen.mock.calls.filter(([type]) => type === 'keydown').at(-1)![1] as (event: KeyboardEvent) => void;
    listen.mockRestore();
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, cancelable: true });
      handler(event);
      return event.defaultPrevented;
    };
    expect(stage().dataset.board).toBe('root');
    expect(press('Backspace')).toBe(true);
    // Escape has no browser default to suppress.
    expect(press('Escape')).toBe(false);
    expect([stage().dataset.file, stage().dataset.board]).toEqual(['index.d2', 'root']);
  });
});
