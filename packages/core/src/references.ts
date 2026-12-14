import { classifyHref, resolveFilePath, type Board } from './index';
import { boardTarget } from './lint-ast';
import { normalizeRouteHash } from './routes';

/** A shape or connection whose link opens a board. `path` and `hash` name that board: `path` is the project path of
 * its file, or `fromPath` (`''` without one) for a board of the file holding the link. */
export type BoardReference = { board: string; id: string; label: string; connection?: boolean; path: string; hash: string };

/** Every link of a compiled file's boards that opens a board, one per element, as the viewer follows them: board IDs
 * (including `_` ancestors) within the file, and file links resolved from `fromPath`. Links to missing boards of this
 * file, external links and, without `fromPath`, file links are left out; a link to a missing board of another file
 * keeps its route, which matches no board. `scanned` is {@link resolveFilePath}'s. */
export function boardReferences(boards: ReadonlyMap<string, Board>, fromPath?: string, scanned = true): BoardReference[] {
  const references: BoardReference[] = [];
  const own = new Map([...boards.values()].map((board) => [board.hash, board]));
  for (const board of boards.values()) {
    const shapes = board.diagram.shapes;
    const label = (shape: (typeof shapes)[number]) => ('label' in shape && shape.label) || shape.id;
    const name = (id: string) => { const shape = shapes.find((item) => item.id === id); return shape ? label(shape) : id; };
    // D2 labels an unlabelled connection that has a link with the link itself, which names nothing to a reader.
    const items = [...shapes.map((shape) => ({ id: shape.id, label: label(shape), link: shape.link })),
      ...(board.diagram.connections ?? []).map((edge) => ({ id: edge.id, label: edge.label && edge.label !== edge.link ? edge.label : `${name(edge.src)} → ${name(edge.dst)}`, link: edge.link, connection: true }))];
    for (const { link, ...item } of items) {
      if (!link) continue;
      const href = classifyHref(link);
      let target: Pick<BoardReference, 'path' | 'hash'> | undefined;
      if (href.kind === 'file') {
        const path = fromPath === undefined ? undefined : resolveFilePath(fromPath, href.path, scanned);
        const hash = normalizeRouteHash(href.hash);
        // A file link to its own file opens one of its boards, as a board link does.
        target = path === undefined ? undefined : path !== fromPath ? { path, hash } : own.has(hash) ? { path, hash } : undefined;
      } else if (href.kind !== 'external') {
        const id = boardTarget(link, board, boards as Map<string, Board>);
        const found = id === undefined ? undefined : boards.get(id);
        target = found && { path: fromPath ?? '', hash: found.hash };
      }
      // A link to the board it is on leads nowhere new.
      if (target && !(target.path === (fromPath ?? '') && target.hash === board.hash)) references.push({ board: board.id, ...item, ...target });
    }
  }
  return references;
}
