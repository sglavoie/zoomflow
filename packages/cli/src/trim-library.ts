import { basename } from 'node:path';

const name = /zf-[\w-]+/gi;
/** Names are compared in lower case, as D2 matches keys in any case. */
const namesIn = (text: string) => (text.match(name) ?? []).map((found) => found.toLowerCase());

type Entry = { name: string; first: number; last: number };

/** The `zf-` entries of the library's top-level `vars` and `classes`, as its own layout writes them:
 * indented by two spaces, on one line or closed by a `}` at the same indent. */
function entries(lines: string[]): Entry[] {
  const found: Entry[] = [];
  let section = false;
  for (let i = 0; i < lines.length; i++) {
    if (/^\S/.test(lines[i]) && !lines[i].startsWith('#')) section = /^(?:vars|classes): \{$/.test(lines[i]);
    const entry = section && /^ {2}(zf-[\w-]+): (.+)$/.exec(lines[i]);
    if (!entry) continue;
    const last = entry[2] === '{' ? lines.indexOf('  }', i) : i;
    // A copy laid out another way is left whole.
    const open = last === i && (entry[2].split('{').length !== entry[2].split('}').length || entry[2].startsWith('|'));
    if (last < 0 || open) return [];
    found.push({ name: entry[1].toLowerCase(), first: i, last });
    i = last;
  }
  return found;
}

/** Blank the library classes and variables a diagram does not name, in the copies staged for native D2.
 * Since v0.10, D2 limits the work of copying imports, classes and variables into boards, with no option to
 * raise it; two boards that import the whole library exceed it. Lines are blanked, not removed, so
 * the positions in D2's messages still match the user's files. */
export function trimLibraries(files: Readonly<Record<string, string>>): Record<string, string> {
  const libraries = Object.keys(files).filter((path) => basename(path) === 'zoomflow.d2');
  const sources = Object.entries(files).filter(([path]) => !libraries.includes(path)).map(([, text]) => text);
  // A name built by a glob or a substitution could be any entry.
  if (sources.some((text) => /zf-[\w-]*(?:\*|\$\{)|\*[\w-]*zf-|\}[\w-]*zf-|zf\\/i.test(text))) return { ...files };
  const trimmed = { ...files };
  for (const path of libraries) {
    const lines = files[path].split('\n');
    const all = entries(lines);
    const owned = new Set(all.flatMap(({ first, last }) => Array.from({ length: last - first + 1 }, (_, i) => first + i)));
    const body = (entry: Entry) => lines.slice(entry.first, entry.last + 1).join('\n');
    // An entry names itself in its key, so count only what its value names.
    const names = (entry: Entry) => namesIn(body(entry).replace(/^ {2}zf-[\w-]+:/, ''));
    const used = new Set([...sources, ...libraries.filter((other) => other !== path).map((other) => files[other]),
      lines.filter((_line, i) => !owned.has(i) && !_line.trimStart().startsWith('#')).join('\n')].flatMap(namesIn));
    const kept = new Set<Entry>();
    for (let grew = true; grew;) {
      grew = false;
      for (const entry of all) {
        if (kept.has(entry) || !used.has(entry.name)) continue;
        kept.add(entry);
        names(entry).forEach((found) => used.add(found));
        grew = true;
      }
    }
    for (const entry of all) if (!kept.has(entry)) lines.fill('', entry.first, entry.last + 1);
    trimmed[path] = lines.join('\n');
  }
  return trimmed;
}
