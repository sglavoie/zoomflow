import { D2 } from '@d2lang/d2';
import { indexBoards, rebaseFileLinks } from '@zoomflow/core';
import type { Viewer } from '@zoomflow/viewer';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { fileReferences, setupPaneBacklinks } from '../src/pane-backlinks';
import { projectFileSystem } from '../src/project-files';
import { displayTitle } from '../src/text';

let d2: D2;
beforeAll(() => { d2 = new D2(); });
afterAll(async () => { await d2?.dispose(); });

it('checks one sibling at a time, abandons the queue on edit and reuses completed results', async () => {
  const fs = { 'index.d2': 'home', 'a.d2': 'a', 'b.d2': '...@index' };
  const result = await d2.compile('home');
  const boards = indexBoards(result.diagram);
  const stage = Object.assign(new EventTarget(), { dataset: { previewState: 'ready' } });
  const setBacklinks = vi.fn();
  const viewer = { stage, setBacklinks, currentBoard: boards.get('root'), documentBoards: boards } as unknown as Viewer;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  const compile = vi.fn(async (path: string) => {
    if (path === 'a.d2') await held;
    return result;
  });
  const scan = setupPaneBacklinks(viewer, {
    project: () => ({ id: 'folder', inputPath: 'index.d2', fs }), hidden: () => false, compile, open() {},
  });
  const first = scan.refresh();
  await vi.waitFor(() => expect(compile).toHaveBeenCalled());
  expect(compile.mock.calls.map(([path]) => path)).toEqual(['a.d2']);
  stage.dispatchEvent(new Event('zf-sourcechange'));
  release();
  await first;
  expect(setBacklinks).toHaveBeenCalledOnce();
  expect(compile).toHaveBeenCalledOnce();
  stage.dataset.previewState = 'stale';
  stage.dispatchEvent(new Event('zf-previewstate'));
  expect(setBacklinks).toHaveBeenLastCalledWith();
  stage.dataset.previewState = 'ready';
  await scan.refresh();
  expect(compile.mock.calls.map(([path]) => path)).toEqual(['a.d2', 'b.d2']);
  fs['index.d2'] = 'changed';
  await scan.refresh();
  expect(compile.mock.calls.map(([path]) => path)).toEqual(['a.d2', 'b.d2', 'b.d2']);
});

/** Each reference as `target ← breadcrumb: label (element)`, as the backlinks list reads them. */
async function references(path: string | undefined, fs: Record<string, string>) {
  const file = path ?? 'index.d2';
  const compiled = await d2.compile({ ...projectFileSystem(file, fs, fs[file]), options: { layout: 'elk' } });
  const boards = indexBoards(rebaseFileLinks(compiled, file), displayTitle(file));
  return fileReferences(boards, path).map(({ target, entry }) =>
    `${target.replace('\n', ' ')} ← ${entry.breadcrumb}: ${entry.label} (${entry.shape ?? `connection ${entry.connection}`})`);
}

it('keeps every element that links to a board, across nested boards, connections and ancestor links', async () => {
  const source = [
    'charge: Charge customer {link: root.layers.Payments}',
    'retry: Retry {link: root.layers.Payments}',
    'charge -> retry: {link: root.layers.Payments}',
    'plain -> charge',
    'docs: {link: "https://example.com"}',
    'gone: {link: root.layers.Missing}',
    'layers: {',
    '  Payments: {',
    '    back: Back {link: _}',
    '    here: {link: root.layers.Payments}',
    '    labelled -> here: Pay now {link: _}',
    '    layers: { Card: { up: {link: _._} } }',
    '  }',
    '}',
  ].join('\n');
  expect(await references('checkout.d2', { 'checkout.d2': source })).toEqual([
    'checkout.d2 #/Payments ← Checkout: Charge customer (charge)',
    'checkout.d2 #/Payments ← Checkout: Retry (retry)',
    'checkout.d2 #/Payments ← Checkout: Charge customer → Retry (connection (charge -> retry)[0])',
    'checkout.d2 #/ ← Checkout › Payments: Back (back)',
    'checkout.d2 #/ ← Checkout › Payments: Pay now (connection (labelled -> here)[0])',
    'checkout.d2 #/ ← Checkout › Payments › Card: up (up)',
  ]);
});

it('resolves file links to project paths and normalized routes, from imported files too', async () => {
  const fs = {
    'shop/checkout.d2': 'pay: {link: "../billing/payments.d2#/Payment Processing"}\nhome: {link: ../index.d2}\nself: {link: "./checkout.d2#/Inner"}\n...@parts\nlayers: { Inner: { i } }',
    'shop/parts.d2': 'renew: {link: "../billing/payments.d2#/Payment%20Processing"}',
    'billing/payments.d2': 'layers: { "Payment Processing": { p } }',
    'index.d2': 'i',
  };
  expect(await references('shop/checkout.d2', fs)).toEqual([
    'billing/payments.d2 #/Payment%20Processing ← Checkout: pay (pay)',
    'billing/payments.d2 #/Payment%20Processing ← Checkout: renew (renew)',
    'index.d2 #/ ← Checkout: home (home)',
    'shop/checkout.d2 #/Inner ← Checkout: self (self)',
  ]);
});

it('outside a project, keeps board links and leaves file links out', async () => {
  expect(await references(undefined, { 'index.d2': 'a: {link: root.layers.B}\nf: {link: ./other.d2}\nlayers: { B: { b } }' }))
    .toEqual([' #/B ← Index: a (a)']);
});
