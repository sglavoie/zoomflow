// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import type { SourceDiagnostic } from '../src/diagnostics';
import { SourceEditor } from '../src/editor';

it('reads the source once per document, including after edits and document switches', () => {
  const editor = new SourceEditor(document.createElement('div'), { panelId: 'p', changed() {}, selected() {}, format() {}, reveal() {} });
  editor.open('x', 'a -> b');
  const read = vi.spyOn(editor.view.state.doc, 'toString');
  expect(editor.source).toBe('a -> b');
  editor.view.dispatch({ selection: { anchor: 1 } });
  expect(editor.source).toBe('a -> b');
  expect(read).toHaveBeenCalledOnce();
  editor.view.dispatch({ changes: { from: 0, to: 1, insert: 'c' } });
  expect(editor.source).toBe('c -> b');
  editor.open('y', 'd');
  expect(editor.source).toBe('d');
  editor.view.destroy();
});

it('drops the markers a document showed before it was reopened', () => {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = new SourceEditor(parent, { panelId: 'p', changed() {}, selected() {}, format() {}, reveal() {} });
  const warning = { severity: 'warning', message: 'missing', filename: 'index', range: { from: 0, to: 1 } } as SourceDiagnostic;
  editor.open('x', 'a -> b');
  editor.diagnostics([warning], 'index', 'x', () => true, () => {});
  expect(parent.querySelectorAll('.cm-lintRange')).toHaveLength(1);
  editor.open('y', 'c');
  editor.open('x', 'a -> b');
  expect(parent.querySelectorAll('.cm-lintRange')).toHaveLength(0);
});
