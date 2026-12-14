import { readFileSync } from 'node:fs';
import { D2, type Diagram } from '@d2lang/d2';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, describe, expect, it } from 'vitest';
import { exportAtlasHtml, exportAtlasZip, exportBoardsHtml, exportBoardsZip, exportGlyphSource, exportSourcesZip, renderExportBoards, type ExportBoard } from '../src/index';

const d2 = new D2();
afterAll(() => d2.dispose());

it('downloads the edited D2 project tree without adding bundled library files', () => {
  const files = unzipSync(exportSourcesZip({ 'main.d2': '...@lib/nodes', 'lib/nodes.d2': 'Node: Edited' }));
  expect(Object.keys(files)).toEqual(['main.d2', 'lib/nodes.d2']);
  expect(strFromU8(files['lib/nodes.d2'])).toBe('Node: Edited');
  expect(() => exportSourcesZip({ '../escape.d2': 'Bad' })).toThrow('Invalid project source path');
});

it('exports source files with mixed-case D2 extensions without renaming them', () => {
  const files = unzipSync(exportSourcesZip({ 'Main.D2': 'a', 'lib/Nodes.d2': 'b' }));
  expect(Object.keys(files)).toEqual(['Main.D2', 'lib/Nodes.d2']);
  expect(strFromU8(files['Main.D2'])).toBe('a');
});

describe('board tree exports', () => {
  it('exports labelled branches, loops and nested targets for the offline walkthrough', async () => {
    const { diagram } = await d2.compile(`start -> decision
decision -> done: Yes
decision -> start: Retry
decision.link: layers.Detail
layers: {Detail: {inside}}`, { layout: 'elk' });
    const boards = await renderExportBoards(diagram, async () => '<svg/>');
    const graph = boards[0].walkthrough!;
    expect(graph.shapes.find(shape => shape.id === 'decision')?.link).toBe('root.layers.Detail');
    expect(graph.connections.map(({ from, to, label }) => ({ from, to, label }))).toEqual([
      { from: 'start', to: 'decision', label: '' },
      { from: 'decision', to: 'done', label: 'Yes' },
      { from: 'decision', to: 'start', label: 'Retry' },
    ]);
    expect(new Set(graph.connections.map(edge => edge.id)).size).toBe(3);
    const html = exportBoardsHtml(boards, { title: 'Walkthrough', script: '', style: '' });
    const data = /<script id="zoomflow-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)![1];
    expect(JSON.parse(data)[0].walkthrough).toEqual(graph);
  });

  it('embeds compiled shape labels and IDs for search, including inherited and empty boards', async () => {
    const { diagram } = await d2.compile(`plain
x: "Café </script> [review]"
layers: {Empty: {}; Details: {x: Nested approval}}
scenarios: {Alternative: {other: Scenario approval}}
steps: {Later: {other: Step approval}}`, { layout: 'elk' });
    const boards = await renderExportBoards(diagram, async () => '<svg/>');
    expect(boards[0].searchShapes).toEqual([{ id: 'plain', label: 'plain' }, { id: 'x', label: 'Café </script> [review]' }]);
    expect(boards.find(board => board.id === 'root.layers.Empty')!.searchShapes).toEqual([]);
    expect(boards.find(board => board.id === 'root.layers.Details')!.searchShapes).toEqual([{ id: 'x', label: 'Nested approval' }]);
    expect(boards.find(board => board.id === 'root.scenarios.Alternative')!.searchShapes).toContainEqual({ id: 'x', label: 'Café </script> [review]' });
    expect(boards.find(board => board.id === 'root.steps.Later')!.searchShapes).toContainEqual({ id: 'other', label: 'Step approval' });
    const html = exportBoardsHtml(boards, { title: 'Search', script: '', style: '' });
    const data = /<script id="zoomflow-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)![1];
    expect(data).not.toContain('</script>');
    expect(JSON.parse(data)[0].searchShapes).toEqual(boards[0].searchShapes);
  });

  it('makes SVG ZIP links navigate between exported boards, preserving external links and graphics', () => {
    const board = (id: string, path: string, svg: string): ExportBoard => ({ id, path, svg, name: id, hash: '#/', empty: false });
    const files = unzipSync(exportBoardsZip([
      board('root', 'root.svg', '<svg><a href="root.layers.Child"/><a xlink:href="https://example.com/?a=1&amp;b=2"/><use href="#icon"/></svg>'),
      board('root.layers.Child', 'a b/child.svg', '<svg><a href="root"/><a href="root.layers.Gone"/></svg>'),
    ]));
    expect(strFromU8(files['root.svg'])).toBe('<svg><a href="a%20b/child.svg"/><a xlink:href="https://example.com/?a=1&amp;b=2"/><use href="#icon"/></svg>');
    expect(strFromU8(files['a b/child.svg'])).toBe('<svg><a href="../root.svg"/><a/></svg>');
  });

  it.each([
    ['order', ['root.svg', 'checkout.svg', 'checkout/charge.svg']],
    ['cycle', ['root.svg', 'A.svg', 'B.svg']],
  ] as const)('exports exactly one SVG per %s tree node, without following links', async (fixture, paths) => {
    const compiled = await d2.compile(readFileSync(`fixtures/${fixture}.d2`, 'utf8'), { layout: 'elk' });
    const targets: string[] = [];
    const boards = await renderExportBoards(compiled.diagram, async (target) => {
      targets.push(target);
      return d2.render(compiled.diagram, { ...compiled.renderOptions, target });
    });
    const files = unzipSync(exportBoardsZip(boards));
    expect(Object.keys(files)).toEqual(paths);
    expect(new Set(targets).size).toBe(paths.length);
    for (const board of boards) {
      expect(strFromU8(files[board.path])).toContain('<svg');
      expect(board.svg).toContain('<svg');
    }
    if (fixture === 'cycle') {
      expect(strFromU8(files['A.svg'])).toContain('href="B.svg"');
      expect(strFromU8(files['B.svg'])).toContain('href="A.svg"');
    } else {
      expect(strFromU8(files['checkout/charge.svg'])).toContain('Capture');
      expect(strFromU8(files['root.svg'])).not.toContain('Capture');
    }
  });

  it('includes unlinked, empty, scenario and step boards with safe distinct paths', async () => {
    const compiled = await d2.compile(`Root
layers: {
  root: {}
  "../escape": {Safe}
  other: {Other}
}
scenarios: {alternate: {Scenario}}
steps: {first: {Step}}`, { layout: 'elk' });
    const boards = await renderExportBoards(compiled.diagram, async (target) => `<svg>${target}</svg>`);
    expect(boards).toHaveLength(6);
    expect(boards.find((board) => board.id === 'root.layers.root')?.empty).toBe(true);
    const paths = Object.keys(unzipSync(exportBoardsZip(boards)));
    expect(paths).toContain('@scenarios/alternate.svg');
    expect(paths).toContain('@steps/first.svg');
    expect(paths).toContain('@root.svg');
    expect(paths.every((path) => !path.split('/').includes('..'))).toBe(true);
    expect(new Set(paths).size).toBe(6);
  });

  it('keeps Unicode ZIP names and replaces only unsafe characters, deduplicating case-insensitively', async () => {
    const compiled = await d2.compile(`layers: {
  "Café": {a}
  "v1.2": {b}
  "a/b\\\\c": {c}
  'x<>:"|?*': {d}
  CON: {e}
  "lpt1.txt": {f}
  "end. ": {g}
  ".": {h}
  "..": {i}
  "Ébène": {j; layers: {inner: {k}}}
  "e\u0301bène": {l; layers: {inner: {m}}}
  "ébène.svg": {n; layers: {deep: {o}}}
}`, { layout: 'elk' });
    const boards = await renderExportBoards(compiled.diagram, async (target) => `<svg>${target}</svg>`);
    expect(boards.map((board) => board.path)).toEqual(['root.svg', 'Café.svg', 'v1.2.svg', 'a_b_c.svg', 'x_______.svg',
      '_CON.svg', '_lpt1.txt.svg', 'end__.svg', '_.svg', '__.svg', 'Ébène.svg', 'Ébène/inner.svg', '@e\u0301bène.svg', '@e\u0301bène/inner.svg',
      '@@ébène.svg.svg', '@@ébène.svg/deep.svg']);
    expect(Object.keys(unzipSync(exportBoardsZip(boards)))).toHaveLength(boards.length);
  });

  it('puts child boards in the folder named after their own board file when names collide', async () => {
    const compiled = await d2.compile('layers: {\n  "a:b": {x}\n  a_b: {y; layers: {i: {z}}}\n}', { layout: 'elk' });
    const boards = await renderExportBoards(compiled.diagram, async (target) => `<svg>${target}</svg>`);
    expect(boards.map((board) => board.path)).toEqual(['root.svg', 'a_b.svg', '@a_b.svg', '@a_b/i.svg']);
  });

  it('zips substituted board contents and rejects duplicate paths', () => {
    const board = (path: string, svg: string): ExportBoard => ({ id: path, name: path, hash: '#/', path, empty: false, svg, parentContext: [], missingLinks: [] });
    const png = new Uint8Array([137, 80, 78, 71]);
    const files = unzipSync(exportBoardsZip([board('root.png', '<svg/>'), board('a.png', '')], (item) => item.id === 'root.png' ? png : 'text'));
    expect(files['root.png']).toEqual(png);
    expect(strFromU8(files['a.png'])).toBe('text');
    expect(() => exportBoardsZip([board('a.svg', ''), board('a.svg', '')])).toThrow('Duplicate export path: a.svg');
  });

  it('reserves PNG filenames before naming folders for child boards', async () => {
    const compiled = await d2.compile('layers: {\n A: {a}\n "A.png": {b; layers: {child: {c}}}\n "root.png": {d; layers: {child: {e}}}\n}', { layout: 'elk' });
    const boards = await renderExportBoards(compiled.diagram, async () => '', [], { extension: 'png' });
    expect(boards.map(board => board.path)).toEqual(['root.png', 'A.png', '@A.png.png', '@A.png/child.png', '@root.png.png', '@root.png/child.png']);
    const paths = Object.keys(unzipSync(exportBoardsZip(boards, () => new Uint8Array([137, 80, 78, 71]))));
    expect(paths.some(path => paths.some(other => other.startsWith(`${path}/`)))).toBe(false);
  });

  it('renders with bounded concurrency in tree order and can skip empty boards', async () => {
    const compiled = await d2.compile('r\nlayers: {a: {x}; b: {}; c: {y}; d: {z}}', { layout: 'elk' });
    let active = 0, peak = 0;
    const rendered: string[] = [];
    const boards = await renderExportBoards(compiled.diagram, async (target) => {
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, target === 'layers.a' ? 30 : 5));
      active--;
      rendered.push(target);
      return `<svg>${target}</svg>`;
    }, [], { concurrency: 2, skipEmpty: true });
    expect(peak).toBe(2);
    expect(rendered).not.toContain('layers.b');
    expect(boards.map((board) => board.svg)).toEqual(['<svg></svg>', '<svg>layers.a</svg>', '', '<svg>layers.c</svg>', '<svg>layers.d</svg>']);
    let calls = 0;
    await expect(renderExportBoards(compiled.diagram, async () => { calls++; throw new Error('render failed'); }, [], { concurrency: 2 }))
      .rejects.toThrow('render failed');
    expect(calls).toBe(2);
  });

  it('escapes labels and titles that would break out of embedded HTML data', async () => {
    const boards = await renderExportBoards({ name: '', shapes: [{ id: 'a' }] } as unknown as Diagram, async () => '<svg><text></script><script>alert(1)</script></text></svg>');
    const html = exportBoardsHtml(boards, { title: '<img src=x onerror=alert(1)>', subtitle: '</p><script>bad()</script>', initialBoard: '</script>', startMode: 'presentation', script: 'void 0;', style: '' });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;/p&gt;&lt;script&gt;bad()&lt;/script&gt;');
    expect(html).toContain('"startMode":"presentation"');
    expect(html.match(/<script/g)).toHaveLength(3);
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">`);
    const json = html.match(/type="application\/json">(.*?)<\/script>/s)![1];
    expect(JSON.parse(json)).toEqual(boards.map((board) => ({ ...board, references: undefined })));
  });

  const face = (scope: string, name: string, data: string) => `@font-face {\n\tfont-family: ${scope}-${name};\n\tsrc: url("data:application/font-woff;base64,${data}");\n}`;
  const boardSvg = (scope: string, fills: string, faces = ['font-bold']) => `<svg><svg class="${scope} d2-svg">` +
    `<style type="text/css"><![CDATA[.appendix-icon{}${faces.map((name) => `.${scope} .text-${name}{font-family:"${scope}-${name}";}${face(scope, name, `${scope}${name}`)}`).join('')}]]></style>` +
    `<style type="text/css"><![CDATA[.shape{}${fills.split(',').map((fill) => `.${scope} .fill-${fill}{fill:red;}`).join('')}]]></style><text class="text-bold">${scope}</text></svg></svg>`;
  const embedded = (html: string) => JSON.parse(html.match(/type="application\/json">(.*?)<\/script>/s)![1]).map((board: { svg: string }) => board.svg);
  const sharedStyle = (html: string) => html.match(/<style id="zoomflow-svg-style">([\s\S]*?)<\/style>/)?.[1];

  it('shares glyph-render fonts and hoists each repeated style variant under its own class', async () => {
    const compiled = await d2.compile('a\nlayers: {b: {c}; d: {e}; empty: {}}', { layout: 'elk' });
    const svgs: Record<string, string> = { '': boardSvg('d2-1', 'N1'), 'layers.b': boardSvg('d2-2', 'N1,N2'),
      'layers.d': boardSvg('d2-3', 'N1', ['font-bold', 'font-mono']) };
    const boards = await renderExportBoards(compiled.diagram, async (target) => svgs[target] ?? '<svg></svg>', [], { skipEmpty: true });
    const glyphs = `<svg class="d2-9 d2-svg"><style><![CDATA[${face('d2-9', 'font-bold', 'ALL')}]]></style></svg>`;
    const html = exportBoardsHtml(boards, { title: 't', script: '', style: '', glyphs });
    const [root, b, d, empty] = embedded(html);
    expect(sharedStyle(html)).toBe([
      '@font-face{font-family:zf-font-bold;src:url("data:application/font-woff;base64,ALL")}',
      '.appendix-icon{}.zf-s0 .text-font-bold{font-family:"zf-font-bold";}',
      '.shape{}.zf-s1 .fill-N1{fill:red;}',
      '.shape{}.zf-s2 .fill-N1{fill:red;}.zf-s2 .fill-N2{fill:red;}',
    ].join('\n'));
    expect(root).toBe('<svg><svg class="d2-1 d2-svg zf-s0 zf-s1"><text class="text-bold">d2-1</text></svg></svg>');
    expect(b).toBe('<svg><svg class="d2-2 d2-svg zf-s0 zf-s2"><text class="text-bold">d2-2</text></svg></svg>');
    // A face the glyph render lacks stays with its board, and so does every later block.
    expect(d).toContain('class="d2-3 d2-svg"');
    expect(d).toContain('font-family:"zf-font-bold"');
    expect(d).toContain(face('d2-3', 'font-mono', 'd2-3font-mono'));
    expect(d).not.toContain('d2-3font-bold');
    expect(empty).toBe('');
  });

  it('keeps styles in each board when unscoped rules differ or no glyph render is available', async () => {
    const compiled = await d2.compile('a\nlayers: {b: {c}}', { layout: 'elk' });
    const svgs: Record<string, string> = { '': boardSvg('d2-1', 'N1'), 'layers.b': boardSvg('d2-2', 'N1').replace('.shape{}', '.shape{x:1}') };
    const boards = await renderExportBoards(compiled.diagram, async (target) => svgs[target]);
    const html = exportBoardsHtml(boards, { title: 't', script: '', style: '' });
    // Without shared fonts, the first block names per-board faces and nothing can move.
    expect(sharedStyle(html)).toBeUndefined();
    expect(embedded(html)).toEqual([svgs[''], svgs['layers.b']]);
    // XMLSerializer output has no CDATA and escapes markup characters in style text.
    const xml = exportBoardsHtml(boards.map((board) => ({ ...board,
      svg: board.svg.replace(/<!\[CDATA\[|\]\]>/g, '').replace('.appendix-icon{}', 'svg &gt; .appendix-icon{}') })),
      { title: 't', script: '', style: '', glyphs: `<svg>${face('d2-9', 'font-bold', 'ALL')}</svg>` });
    expect(sharedStyle(xml)).toContain('svg > .appendix-icon{}.zf-s0 .text-font-bold{font-family:"zf-font-bold";}');
  });

  it('builds glyph source that D2 compiles with every shown character, including quotes', async () => {
    const boards = [{ empty: false, svg: '<svg><style>.x{}</style><text>Ça &amp; "it\'s" ${x} \\ 漢</text></svg>' },
      { empty: true, svg: '<svg><text>never</text></svg>' }, { empty: false, svg: '<svg><text>Ç</text></svg>' }] as ExportBoard[];
    const source = exportGlyphSource(boards)!;
    const labels = (await d2.compile(source, { layout: 'elk' })).diagram.shapes.map((shape) => ('label' in shape && shape.label) || '');
    expect(new Set(labels.join(''))).toEqual(new Set('Ça&"it\'s${x}\\漢'));
    expect(exportGlyphSource([boards[2], { empty: false, svg: '<svg><text> </text></svg>' }] as ExportBoard[])).toBe("b0: 'Ç'\nr0: 'Ç' {style.bold: false}\nb0 -> r0: 'Ç'\n");
    expect(exportGlyphSource([{ empty: false, svg: '<svg><text> </text></svg>' }, { empty: false, svg: '<svg/>' }] as ExportBoard[])).toBeUndefined();
    // Styles are shared only between two or more shown boards, so one would waste the render.
    expect(exportGlyphSource(boards.slice(0, 2))).toBeUndefined();
  });

  it('covers shell text and empty-board names even in a single-board export', async () => {
    const boards = [{ empty: true, name: 'Łódź', svg: '' }] as ExportBoard[];
    const source = exportGlyphSource(boards, 'Résumé — café')!;
    const labels = (await d2.compile(source, { layout: 'elk' })).diagram.shapes.map((shape) => ('label' in shape && shape.label) || '').join('');
    for (const char of 'ŁódźRésumé—café0123456789…−') expect(labels).toContain(char);
  });
});

describe('atlas exports', () => {
  const svg = (label: string, href = '') => `<svg>${href ? `<a href="${href}">` : ''}<text>${label}</text>${href ? '</a>' : ''}</svg>`;
  async function documents() {
    const index = await renderExportBoards((await d2.compile('Health: {link: ./health.d2}\nlayers: {Work: {Plan: {link: "./work/plan.d2#/Q1"}}}', { layout: 'elk' })).diagram,
      async (target) => target ? svg('Plan', './work/plan.d2#/Q1') : svg('Health', './health.d2'));
    const health = await renderExportBoards((await d2.compile('Sleep\nHome: {link: ./index.d2}', { layout: 'elk' })).diagram, async () => svg('Home', './index.d2'));
    const plan = await renderExportBoards((await d2.compile('Up: {link: "../health.d2"}\nlayers: {Q1: {Goal}}', { layout: 'elk' })).diagram,
      async (target) => target ? svg('Goal') : svg('Up', '../health.d2'));
    return [{ path: 'index.d2', name: 'index', boards: index }, { path: 'health.d2', name: 'health', boards: health },
      { path: 'work/plan.d2', name: 'work/plan', boards: plan }];
  }

  it('lists, for each board, the elements of the bundled files that link to it', async () => {
    const render = async (path: string, source: string) =>
      renderExportBoards((await d2.compile(source, { layout: 'elk' })).diagram, async () => svg(''), [], { path });
    const html = exportAtlasHtml([
      { path: 'index.d2', name: 'index', boards: await render('index.d2', 'Plan: {link: "./work/plan.d2#/Q 1"}\nUp: {link: root.layers.W}\nGone: {link: ./gone.d2}\nlayers: {W: {back: {link: _}}}') },
      { path: 'work/plan.d2', name: 'work/plan', boards: await render('work/plan.d2', 'Home: {link: ../index.d2}\nGoal -> Home: {link: "#/"}\nlayers: {"Q 1": {Goal: {link: "../index.d2#/W"}}}') },
    ], { title: 'Life', script: 'void 0;', style: '' });
    const boards: ExportBoard[] = JSON.parse(html.match(/id="zoomflow-data" type="application\/json">(.*?)<\/script>/s)![1]);
    expect(Object.fromEntries(boards.map((board) => [`${board.file} ${board.id}`, board.backlinks?.map((item) => `${item.file} ${item.board} ${item.label}`)]))).toEqual({
      'index.d2 root': ['index.d2 root.layers.W back', 'work/plan.d2 root Home'],
      'index.d2 root.layers.W': ['index.d2 root Up', 'work/plan.d2 root.layers.Q 1 Goal'],
      'work/plan.d2 root': undefined,
      'work/plan.d2 root.layers.Q 1': ['index.d2 root Plan'],
    });
    expect(boards.some((board) => 'references' in board)).toBe(false);
    // One file's export has no other files to link from; its own boards still list each other.
    const single = exportBoardsHtml(await render('index.d2', 'a: {link: root.layers.B}\nb: {link: ./x.d2}\nlayers: {B: {c}}'), { title: 't', script: '', style: '' });
    expect(JSON.parse(single.match(/id="zoomflow-data" type="application\/json">(.*?)<\/script>/s)![1]).map((board: ExportBoard) => board.backlinks))
      .toEqual([undefined, [{ board: 'root', id: 'a', label: 'a' }]]);
  });

  it('bundles every file in one offline HTML, routing other files under #/@file/', async () => {
    const html = exportAtlasHtml(await documents(), { title: 'Life', script: 'void 0;', style: '' });
    expect(html).toContain(`content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'"`);
    const boards: ExportBoard[] = JSON.parse(html.match(/id="zoomflow-data" type="application\/json">(.*?)<\/script>/s)![1]);
    expect(boards.map((board) => [board.file, board.id, board.hash])).toEqual([
      ['index.d2', 'root', '#/'], ['index.d2', 'root.layers.Work', '#/Work'],
      ['health.d2', 'root', '#/@file/health.d2'],
      ['work/plan.d2', 'root', '#/@file/work%2Fplan.d2'], ['work/plan.d2', 'root.layers.Q1', '#/@file/work%2Fplan.d2/Q1'],
    ]);
    expect(JSON.parse(html.match(/id="zoomflow-files" type="application\/json">(.*?)<\/script>/s)![1])).toEqual([
      { path: 'index.d2', name: 'index' }, { path: 'health.d2', name: 'health' }, { path: 'work/plan.d2', name: 'work/plan' }]);
    // One file's HTML export stays without file names.
    expect(exportBoardsHtml((await documents())[0].boards, { title: 't', script: '', style: '' })).not.toContain('zoomflow-files');
  });

  it('zips other files in their own folders and points file links at their requested boards', async () => {
    const files = unzipSync(exportAtlasZip(await documents()));
    expect(Object.keys(files)).toEqual(['root.svg', 'Work.svg', '@files/health.d2/root.svg', '@files/work/plan.d2/root.svg', '@files/work/plan.d2/Q1.svg']);
    expect(strFromU8(files['root.svg'])).toContain('href="@files/health.d2/root.svg"');
    expect(strFromU8(files['Work.svg'])).toContain('href="@files/work/plan.d2/Q1.svg"');
    expect(strFromU8(files['@files/health.d2/root.svg'])).toContain('href="../../root.svg"');
    expect(strFromU8(files['@files/work/plan.d2/root.svg'])).toContain('href="../../health.d2/root.svg"');
  });

  it('keeps board links within their own atlas file and resolves fragments to the nearest board', async () => {
    const [index, health, plan] = await documents();
    index.boards[0].svg = '<svg><a href="root.layers.Work"/><a href="./work/plan.d2#/Q%201/Missing"/><a href="./work/plan.d2#/Missing"/></svg>';
    health.boards[0].svg = '<svg><a href="root.layers.Work"/></svg>';
    plan.boards[0].svg = '<svg><a href="root.layers.Q1"/></svg>';
    plan.boards[1].hash = '#/Q%201';
    index.boards[1].svg = '<svg><a xlink:href="./work/plan.d2#/Q 1/"/></svg>';
    const files = unzipSync(exportAtlasZip([index, health, plan]));
    expect(strFromU8(files['root.svg'])).toBe('<svg><a href="Work.svg"/><a href="@files/work/plan.d2/Q1.svg"/><a href="@files/work/plan.d2/root.svg"/></svg>');
    expect(strFromU8(files['Work.svg'])).toContain('xlink:href="@files/work/plan.d2/Q1.svg"');
    expect(strFromU8(files['@files/health.d2/root.svg'])).toBe('<svg><a/></svg>');
    expect(strFromU8(files['@files/work/plan.d2/root.svg'])).toBe('<svg><a href="Q1.svg"/></svg>');
  });

  it('keeps links to files outside the export and avoids a board folder named @files', async () => {
    const [index, health] = await documents();
    index.boards.push({ ...index.boards[1], id: 'x', path: '@files/x.svg' });
    const files = unzipSync(exportAtlasZip([index, health]));
    expect(Object.keys(files)).toContain('@@files/health.d2/root.svg');
    expect(strFromU8(files['Work.svg'])).toContain('href="./work/plan.d2#/Q1"');
  });

  it('gives files whose paths differ only in case their own folders, which macOS and Windows would merge', async () => {
    const [index, health] = await documents();
    const upper = { ...health, path: 'Health.d2', name: 'Health' };
    index.boards[0] = { ...index.boards[0], svg: '<svg><a href="./health.d2"/><a href="./Health.d2"/></svg>' };
    const files = unzipSync(exportAtlasZip([index, health, upper]));
    expect(Object.keys(files)).toContain('@files/health.d2/root.svg');
    expect(Object.keys(files)).toContain('@files/@Health.d2/root.svg');
    expect(strFromU8(files['root.svg'])).toContain('href="@files/@Health.d2/root.svg"');
  });

  it('names file folders that Windows rejects as board names are, and keeps file links to them', async () => {
    const [index, health] = await documents();
    index.boards[0] = { ...index.boards[0], svg: '<svg><a href="./aux.d2"/><a href="./a:b%3F.d2"/></svg>' };
    const files = unzipSync(exportAtlasZip([index, { ...health, path: 'aux.d2' }, { ...health, path: 'a:b?.d2' }, { ...health, path: 'notes. /x.d2' }]));
    expect(Object.keys(files).filter((path) => path.startsWith('@files/'))).toEqual(
      ['@files/_aux.d2/root.svg', '@files/a_b_.d2/root.svg', '@files/notes__/x.d2/root.svg']);
    expect(strFromU8(files['root.svg'])).toContain('href="@files/_aux.d2/root.svg"');
  });

  it('keeps missing file links for the offline viewer to restore', async () => {
    const compiled = await d2.compile('Gone: {link: ./gone.d2}', { layout: 'elk' });
    const diagnostic = { rule: 'dangling-file-link', severity: 'error', message: 'Missing', board: 'root', shape: 'Gone', target: './gone.d2' } as const;
    const boards = await renderExportBoards(compiled.diagram, async () => '<svg/>', [diagnostic]);
    expect(boards[0].missingLinks).toEqual([diagnostic]);
  });
});
