import { boardReferences, indexBoards, rebaseFileLinks, type Board, type CompileResponse } from '@zoomflow/core';
import type { Viewer } from '@zoomflow/viewer';
import { isEngineUnavailable } from './compiler';
import type { ProjectSearchEntry } from './project-search';
import { displayTitle, plural } from './text';

/** An element linking to a board, as a search match on its own board, so it opens like one. A connection has no
 * `shape`; `connection` names it instead. */
export type BacklinkEntry = ProjectSearchEntry & { connection?: string; backlink: true };
/** A backlink with the board it opens: `path` (`''` outside a project) and route. */
type Reference = { target: string; entry: BacklinkEntry };
type Project = { id: string; fs: Record<string, string>; inputPath: string };

const targetKey = (path: string, hash: string) => `${path}\n${hash}`;

/** The links of a file's boards to boards, as backlinks from `path` (undefined outside a project). */
export function fileReferences(boards: ReadonlyMap<string, Board>, path?: string): Reference[] {
  return boardReferences(boards, path).map((reference) => {
    const trail: string[] = [];
    for (let id: string | undefined = reference.board; id; id = boards.get(id)!.parent) trail.unshift(id);
    return { target: targetKey(reference.path, reference.hash), entry: { file: path ?? '', hash: boards.get(reference.board)!.hash,
      board: reference.board, trail, breadcrumb: trail.map((id) => boards.get(id)!.name).join(' › '), label: reference.label,
      ...reference.connection ? { connection: reference.id } : { shape: reference.id }, backlink: true } };
  });
}

/** The latest compile of each project file, by project and path, shared by both panes. Imports (`@`) can bring links
 * from any file, so a file that has one is compiled again whenever any source changes; others only when theirs does. */
const compiled = new Map<string, { stamp: string; result: Promise<Reference[]>; value?: Reference[] | Error }>();

export function setupPaneBacklinks(viewer: Viewer, host: {
  /** The folder project of the document on view, or undefined for a single file, draft or example. */
  project: () => Project | undefined;
  /** The document on view has no backlinks of its own, as the generated atlas map. */
  hidden: () => boolean;
  compile: (path: string, fs: Record<string, string>) => Promise<CompileResponse>;
  open: (entry: BacklinkEntry) => void;
}) {
  let run = 0;

  function references(project: Project, path: string, key: string, stamp: string) {
    let cached = compiled.get(key);
    if (cached?.stamp !== stamp) {
      const entry: NonNullable<typeof cached> = { stamp, result: (async () => {
        const diagram = rebaseFileLinks(await host.compile(path, project.fs), path);
        return fileReferences(indexBoards(diagram, displayTitle(path)), path);
      })() };
      entry.result.then((value) => { entry.value = value; }, (error: unknown) => {
        entry.value = error instanceof Error ? error : new Error(String(error));
        // A restart that cuts a compile short says nothing about the file: try again next time.
        if (isEngineUnavailable(error) && compiled.get(key) === entry) compiled.delete(key);
      });
      compiled.set(key, cached = entry);
    }
    return cached.result;
  }

  /** Show what links to the board on view: this file's links from its latest preview at once, then other project
   * files' as they compile, one at a time. A newer board or edit abandons the rest. */
  async function refresh() {
    const current = ++run;
    const board = viewer.currentBoard;
    const project = host.project();
    const boards = viewer.documentBoards;
    if (!board || host.hidden() || (!project && boards.size < 2)) { viewer.setBacklinks(); return; }
    const here = targetKey(project?.inputPath ?? '', board.hash);
    const own = fileReferences(boards, project?.inputPath);
    const files = project ? Object.entries(project.fs).sort(([a], [b]) => a.localeCompare(b)) : [];
    const others = files.filter(([path]) => path !== project?.inputPath);
    const results = new Map<string, Reference[] | Error>();
    let stopped = false;
    const publish = () => {
      const failed = [...results.values()].filter((value) => value instanceof Error).length;
      const left = stopped ? 0 : others.length - results.size;
      const items = [...own, ...others.flatMap(([path]) => { const value = results.get(path); return Array.isArray(value) ? value : []; })]
        .filter((reference) => reference.target === here).map(({ entry }) => ({ label: entry.label, origin: entry.breadcrumb,
          file: entry.file !== (project?.inputPath ?? '') ? entry.file : undefined, connection: Boolean(entry.connection), activate: () => host.open(entry) }));
      viewer.setBacklinks({ board: board.name, items, pending: left ? `Checking ${plural(left, 'more file')}…` : undefined,
        note: stopped ? 'Stopped checking other files because the diagram engine was unavailable.'
          : failed ? `${plural(failed, 'file')} did not compile, so ${failed === 1 ? 'its links are' : 'their links are'} not included.` : undefined });
    };
    if (!project) { publish(); return; }
    // Only read the cache here. Starting every miss would queue the whole folder ahead of the next preview.
    let projectStamp: string | undefined;
    const pending = [];
    for (const [path, source] of others) {
      const key = `${project.id}\n${path}`;
      const stamp = source.includes('@') ? (projectStamp ??= JSON.stringify(files)) : source;
      const cached = compiled.get(key);
      if (cached?.stamp === stamp && cached.value) results.set(path, cached.value);
      else pending.push({ path, key, stamp });
    }
    publish();
    for (const { path, key, stamp } of pending) {
      // Give input and previews a turn between files.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (current !== run) return;
      try { results.set(path, await references(project, path, key, stamp)); }
      catch (error) {
        if (current !== run) return;
        if (isEngineUnavailable(error)) { stopped = true; publish(); return; }
        results.set(path, error instanceof Error ? error : new Error(String(error)));
      }
      if (current !== run) return;
      publish();
    }
  }

  for (const type of ['zf-boardchange', 'zf-activeboardchange']) viewer.stage.addEventListener(type, () => void refresh());
  for (const type of ['zf-sourcechange', 'zf-suspend', 'zf-destroy']) viewer.stage.addEventListener(type, () => { ++run; });
  viewer.stage.addEventListener('zf-previewstate', () => {
    // A failed preview has no board change to replace the cancelled scan's progress.
    if (viewer.stage.dataset.previewState === 'stale') viewer.setBacklinks();
  });
  return { refresh };
}
