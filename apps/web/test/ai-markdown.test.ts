// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { renderMarkdown } from '../src/ai-markdown';

const html = (text: string) => {
  const host = document.createElement('div');
  host.append(renderMarkdown(text));
  return host.innerHTML;
};

it('renders the Markdown subset answers use', () => {
  expect(html('# Title\n\nSome **bold** and *italic* with `code`.')).toBe('<h4>Title</h4><p>Some <strong>bold</strong> and <em>italic</em> with <code>code</code>.</p>');
  expect(html('- one\n- two\n  continued\n\n3. three\n4. four')).toBe('<ul><li>one</li><li>two continued</li></ul><ol start="3"><li>three</li><li>four</li></ol>');
  expect(html('```d2\na -> b\n```')).toBe('<pre><code data-language="d2">a -&gt; b</code></pre>');
  expect(html('> quoted\n> text')).toBe('<blockquote><p>quoted text</p></blockquote>');
});

it('never turns answer text into markup or live links', () => {
  expect(html('<img src=x onerror=alert(1)> **<b>hi</b>**')).toBe('<p>&lt;img src=x onerror=alert(1)&gt; <strong>&lt;b&gt;hi&lt;/b&gt;</strong></p>');
  expect(html('[docs](javascript:alert(1))')).toBe('<p>docs (javascript:alert(1))</p>');
  const host = document.createElement('div');
  host.append(renderMarkdown('see [D2](https://d2lang.com) and snake_case_name'));
  expect(host.querySelector('a')).toBeNull();
  expect(host.textContent).toBe('see D2 (https://d2lang.com) and snake_case_name');
});
