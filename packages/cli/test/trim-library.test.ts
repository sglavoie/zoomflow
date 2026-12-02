import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { trimLibraries } from '../src/trim-library';

const library = readFileSync(new URL('../../../stdlib/zoomflow.d2', import.meta.url), 'utf8');
const trim = (source: string, text = library) => trimLibraries({ 'main.d2': source, 'zoomflow.d2': text })['zoomflow.d2'];
const keys = (text: string) => [...text.matchAll(/^ {2}(zf-[\w-]+):/gm)].map((match) => match[1]);

it('keeps the named entries and the variables they use, on their own lines', () => {
  const trimmed = trim('...@zoomflow\na: {class: [zf-step; ZF-Filled]}');
  expect(keys(trimmed)).toEqual(['zf-slate', 'zf-surface', 'zf-ink', 'zf-step', 'zf-filled']);
  const original = library.split('\n');
  const lines = trimmed.split('\n');
  expect(lines).toHaveLength(original.length);
  lines.forEach((line, i) => expect(['', original[i]]).toContain(line));
  expect(trimmed).toContain('d2-config');
  expect(trimmed).toContain('(*** -> ***)[*]');
});

it('keeps a variable the diagram uses directly', () => {
  expect(keys(trim('a.style.fill: ${zf-yes}'))).toEqual(['zf-yes', 'zf-yes']);
});

it.each(['classes.zf-*.style.bold: true', 'a.class: zf-accent-${n}', 'a.class: ${kind}zf-step', 'classes.*zf-x.width: 1'])(
  'keeps everything when a name is computed: %s', (source) => { expect(trim(source)).toBe(library); });

it.each(['classes: {\n  zf-a: {shape: oval; style: {\n    bold: true\n  }}\n}', 'classes: {\n  zf-a: |md\n    x\n  |\n}', 'classes: {\n  zf-a: {\n    width: 1 }\n}'])(
  'leaves a library laid out another way whole', (text) => { expect(trim('x', text)).toBe(text); });

it('trims every library, and leaves the other files as they are', () => {
  const files = trimLibraries({ 'a.d2': 'x.class: zf-step', 'zoomflow.d2': library, 'sub/zoomflow.d2': library });
  expect(files['a.d2']).toBe('x.class: zf-step');
  expect(files['sub/zoomflow.d2']).toContain('zf-step');
  expect(keys(files['sub/zoomflow.d2'])).not.toContain('zf-mind');
});
