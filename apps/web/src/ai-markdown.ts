/** A small Markdown subset for AI answers, built as DOM nodes: model output never becomes markup.
 * Supports paragraphs, headings, bullet and numbered lists, fenced code, block quotes, `code`, **bold** and *italic*.
 * Links show their text and address as plain text, since an answer must not navigate the page. */
export function renderMarkdown(text: string, doc: Document = document): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let index = 0;
  const element = <K extends keyof HTMLElementTagNameMap>(tag: K, children: (Node | string)[] = []) => {
    const node = doc.createElement(tag);
    node.append(...children);
    return node;
  };
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }
    const fence = /^\s*(```|~~~)\s*([\w+-]*)\s*$/.exec(line);
    if (fence) {
      const body: string[] = [];
      for (index++; index < lines.length && !lines[index].trimStart().startsWith(fence[1]); index++) body.push(lines[index]);
      index++;
      const code = element('code', [body.join('\n')]);
      if (fence[2]) code.dataset.language = fence[2];
      fragment.append(element('pre', [code]));
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      // Answers sit inside a small card; headings stay below the page's own.
      const level = Math.min(6, heading[1].length + 3) as 4 | 5 | 6;
      fragment.append(element(`h${level}`, inline(heading[2], doc)));
      index++;
      continue;
    }
    const bullet = /^\s*([-*+]|\d+[.)])\s+/;
    if (bullet.test(line)) {
      const ordered = /^\s*\d/.test(line);
      const items: Node[] = [];
      while (index < lines.length && bullet.test(lines[index]) && /^\s*\d/.test(lines[index]) === ordered) {
        const parts = [lines[index].replace(bullet, '')];
        // Indented continuation lines belong to the item.
        for (index++; index < lines.length && /^\s{2,}\S/.test(lines[index]) && !bullet.test(lines[index]); index++) parts.push(lines[index].trim());
        items.push(element('li', inline(parts.join(' '), doc)));
      }
      const list = element(ordered ? 'ol' : 'ul', items);
      if (ordered) {
        const start = Number(/^\s*(\d+)/.exec(line)![1]);
        if (start !== 1) list.setAttribute('start', String(start));
      }
      fragment.append(list);
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      for (; index < lines.length && /^\s*>/.test(lines[index]); index++) quoted.push(lines[index].replace(/^\s*>\s?/, ''));
      fragment.append(element('blockquote', [renderMarkdown(quoted.join('\n'), doc)]));
      continue;
    }
    const paragraph: string[] = [];
    for (; index < lines.length && lines[index].trim() && !bullet.test(lines[index]) && !/^(#{1,6})\s|^\s*(```|~~~|>)/.test(lines[index]); index++) paragraph.push(lines[index].trim());
    fragment.append(element('p', inline(paragraph.join(' '), doc)));
  }
  return fragment;
}

/** Inline code first, so its contents stay literal; then links, bold and italic. */
export function inline(text: string, doc: Document = document): (Node | string)[] {
  const out: (Node | string)[] = [];
  const pattern = /`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*\s][^*]*)\*|(?<![\w])_([^_\s][^_]*)_(?![\w])/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) out.push(text.slice(last, match.index));
    last = match.index + match[0].length;
    const [, code, linkText, href, bold, boldAlt, italic, italicAlt] = match;
    if (code !== undefined) out.push(Object.assign(doc.createElement('code'), { textContent: code }));
    else if (linkText !== undefined) out.push(`${linkText} (${href})`);
    else if (bold ?? boldAlt) { const node = doc.createElement('strong'); node.append(...inline(bold ?? boldAlt!, doc)); out.push(node); }
    else { const node = doc.createElement('em'); node.append(...inline(italic ?? italicAlt!, doc)); out.push(node); }
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
