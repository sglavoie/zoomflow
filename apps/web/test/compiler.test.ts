import { D2 } from '@d2lang/d2';
import { expect, it, vi } from 'vitest';
import { CompilerStartupError, createCompiler, isEngineUnavailable } from '../src/compiler';
import { projectFileSystem } from '../src/project-files';

vi.mock('../src/fonts', () => ({ diagramFonts: async () => ({}) }));

it('skips the cross-board glob in the worker and matches D2 on every board', async () => {
  const compiler = createCompiler();
  const native = new D2();
  try {
    const { d2 } = await compiler.get();
    const input = projectFileSystem('dir/main.d2', {}, `# Built with Zoomflow
...@zoomflow
a -> b: {target-arrowhead.shape: none}
b <- c
c <-> d
d -- a
layers.detail: {group: {a -> b: {class: zf-emphasis}}}
scenarios.other: {a -> c}
steps.next: {d -> b}`);
    const expected = await native.compile(input, { layout: 'elk' });
    const result = await d2.compile(input, { layout: 'elk' });
    expect(result.fs['dir/zoomflow.d2']).not.toContain('(*** -> ***)[*]');
    expect(input.fs['dir/zoomflow.d2']).toContain('(*** -> ***)[*]');
    expect(result.diagram).toEqual(expected.diagram);
    expect(result.graph.layers?.[0]?.edges[0]?.attributes?.style.strokeWidth).toEqual({ value: '1' });
  } finally { compiler.dispose(); await native.dispose(); }
});

it('leaves authored widths, local libraries and scoped imports to D2', async () => {
  const compiler = createCompiler();
  try {
    const { d2 } = await compiler.get();
    const compile = (source: string, files = {}) => d2.compile(projectFileSystem('main.d2', files, source), { layout: 'elk' });
    const custom = await compile('...@zoomflow\na -> b: {style.stroke-width: 4}');
    expect(custom.diagram.connections[0].strokeWidth).toBe(4);
    const local = await compile('...@zoomflow\na -> b', { 'zoomflow.d2': 'direction: right' });
    expect(local.diagram.connections[0].strokeWidth).toBe(2);
    const scoped = await compile('a -> b\nlayers.detail: {\n...@zoomflow\nc -> d\n}');
    expect(scoped.diagram.connections[0].strokeWidth).toBe(2);
    expect(scoped.diagram.layers?.[0]?.connections[0].strokeWidth).toBe(1);
  } finally { compiler.dispose(); }
});

it('shares initialization, retries failures, and caches only successful resources', async () => {
  const resources = { d2: { compile: vi.fn(), render: vi.fn(), dispose: vi.fn() }, fonts: {} };
  const load = vi.fn().mockRejectedValueOnce(new Error('Worker unavailable')).mockResolvedValue(resources);
  const compiler = createCompiler(load);
  const first = compiler.get();
  expect(compiler.get()).toBe(first);
  await expect(first).rejects.toBeInstanceOf(CompilerStartupError);
  expect(compiler.ready).toBe(false);
  expect(await compiler.get()).toBe(resources);
  expect(await compiler.get()).toBe(resources);
  expect(load).toHaveBeenCalledTimes(2);
  expect(compiler.ready).toBe(true);
  compiler.dispose();
  expect(resources.d2.dispose).toHaveBeenCalledOnce();
});

it('restarts the worker and does not let obsolete startup replace the new resources', async () => {
  const old = { d2: { dispose: vi.fn() }, fonts: {} };
  const fresh = { d2: { dispose: vi.fn() }, fonts: {} };
  let resolve!: (value: unknown) => void;
  const load = vi.fn().mockImplementationOnce(() => new Promise((done) => { resolve = done; })).mockResolvedValue(fresh);
  const compiler = createCompiler(load);
  const first = compiler.get();
  compiler.restart();
  expect(await compiler.get()).toBe(fresh);
  resolve(old);
  await expect(first).rejects.toBeInstanceOf(CompilerStartupError);
  expect(old.d2.dispose).toHaveBeenCalledOnce();
  expect(await compiler.get()).toBe(fresh);
  compiler.restart();
  expect(fresh.d2.dispose).toHaveBeenCalledOnce();
  expect(compiler.ready).toBe(false);
});

it('tells engine failures apart from source errors', () => {
  expect(isEngineUnavailable(new CompilerStartupError(new Error('Worker unavailable')))).toBe(true);
  expect(isEngineUnavailable(new Error('D2 instance has been disposed'))).toBe(true);
  expect(isEngineUnavailable(new Error('Workspace closed'))).toBe(true);
  expect(isEngineUnavailable(new Error('example.d2:1:9: maps must be terminated with }'))).toBe(false);
  expect(isEngineUnavailable('D2 instance has been disposed')).toBe(false);
});

it('aborts an initializing worker when background work is disposed', async () => {
  let signal!: AbortSignal;
  const load = vi.fn((value: AbortSignal) => {
    signal = value;
    return new Promise<never>((_resolve, reject) => value.addEventListener('abort', () => reject(value.reason)));
  });
  const compiler = createCompiler(load);
  const result = compiler.get();
  compiler.dispose();
  expect(signal.aborted).toBe(true);
  await expect(result).rejects.toBeInstanceOf(CompilerStartupError);
});
