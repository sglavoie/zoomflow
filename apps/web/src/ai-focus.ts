import { classifyHref, type Board } from '@zoomflow/core';

/** What the reader asked about: a shape (or container) or a connection, on one board. */
export type AskTarget = { kind: 'shape' | 'connection'; board: string; id: string };
export type FocusKind = 'shape' | 'container' | 'connection';

/** Linked files keep the focus block within the server's limits, together with the source. */
export const FOCUS_FILE_BUDGET = 60_000;
const LIST_LIMIT = 40;

type Shape = Board['diagram']['shapes'][number];
type Connection = Board['diagram']['connections'][number];

const shapeLabel = (shape: Shape | undefined, id: string) => (shape && 'label' in shape && shape.label?.trim()) || id;
const quoteText = (text: string) => JSON.stringify(text);

function labels(board: Board) {
  return new Map(board.diagram.shapes.map(shape => [shape.id, shapeLabel(shape, shape.id)]));
}
const parentId = (id: string) => {
  // Shape ids are dotted paths; quoted parts may contain dots, so split outside quotes only.
  const parts = id.match(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^.]+/g) ?? [id];
  return parts.length > 1 ? parts.slice(0, -1).join('.') : undefined;
};
const isChild = (id: string, parent: string) => id.startsWith(`${parent}.`) && parentId(id) === parent;

/** Whether the target still exists on its board, and what kind it is. */
export function focusKind(target: AskTarget, boards: ReadonlyMap<string, Board>): FocusKind | undefined {
  const board = boards.get(target.board);
  if (!board) return;
  if (target.kind === 'connection') return board.diagram.connections.some(edge => edge.id === target.id) ? 'connection' : undefined;
  if (!board.diagram.shapes.some(shape => shape.id === target.id)) return;
  return board.diagram.shapes.some(shape => isChild(shape.id, target.id)) ? 'container' : 'shape';
}

/** The board names from the root down to `board`, by their display names. */
export function breadcrumb(board: string, boards: ReadonlyMap<string, Board>, names?: ReadonlyMap<string, string>): string[] {
  const trail: string[] = [];
  for (let id: string | undefined = board; id; id = boards.get(id)?.parent) trail.unshift(names?.get(id) ?? boards.get(id)?.name ?? id);
  return trail;
}

/** A short name for the popover heading: `Checkout`, or `Checkout → Charge` for a connection. */
export function focusTitle(target: AskTarget, boards: ReadonlyMap<string, Board>): string {
  const board = boards.get(target.board);
  if (!board) return target.id;
  const names = labels(board);
  if (target.kind === 'connection') {
    const edge = board.diagram.connections.find(item => item.id === target.id);
    if (!edge) return target.id;
    return `${names.get(edge.src) ?? edge.src} → ${names.get(edge.dst) ?? edge.dst}`;
  }
  return names.get(target.id) ?? target.id;
}

function list<T>(items: T[], line: (item: T) => string) {
  const shown = items.slice(0, LIST_LIMIT).map(item => `  - ${line(item)}`);
  if (items.length > LIST_LIMIT) shown.push(`  - …and ${items.length - LIST_LIMIT} more`);
  return shown.length ? shown.join('\n') : '  (none)';
}

export function connectionArrow(edge: Connection) {
  return edge.srcArrow !== 'none' && edge.dstArrow !== 'none' ? '<->' : edge.dstArrow !== 'none' ? '->' : edge.srcArrow !== 'none' ? '<-' : '--';
}

function edgeLine(edge: Connection, names: Map<string, string>) {
  return `${quoteText(names.get(edge.src) ?? edge.src)} ${connectionArrow(edge)} ${quoteText(names.get(edge.dst) ?? edge.dst)}${edge.label?.trim() ? ` (label: ${quoteText(edge.label.trim())})` : ''}`;
}

/** What a linked board contains, so a question about a drill-down shape can mention its detail. */
function boardSummary(board: Board) {
  const names = labels(board);
  return [`  Shapes:\n${list(board.diagram.shapes, shape => `${quoteText(names.get(shape.id)!)} (id: ${shape.id})`).replaceAll('\n', '\n  ')}`,
    `  Connections:\n${list(board.diagram.connections, edge => edgeLine(edge, names)).replaceAll('\n', '\n  ')}`].join('\n');
}

export type FocusOptions = {
  /** Board display names, as the breadcrumbs show them. */
  names?: ReadonlyMap<string, string>;
  /** Project files by path, for linked files in a folder project. */
  files?: Readonly<Record<string, string>>;
  /** Resolves a file link on the target to a project path. */
  resolveFile?: (link: string) => string | undefined;
  budget?: number;
};

/** A plain-text description of what the reader is looking at: the target, its surroundings, where it sits in the
 * drill-down, and what it opens. The server sends it beside the whole source, as diagram data. */
export function describeFocus(target: AskTarget, boards: ReadonlyMap<string, Board>, options: FocusOptions = {}): string | undefined {
  const board = boards.get(target.board);
  const kind = focusKind(target, boards);
  if (!board || !kind) return;
  const names = labels(board);
  const lines = [`Board path (breadcrumb): ${breadcrumb(board.id, boards, options.names).join(' › ')}`, `Board id: ${board.id}`];
  let link = '';
  if (kind === 'connection') {
    const edge = board.diagram.connections.find(item => item.id === target.id)!;
    lines.push('Focused element: connection', `Connection: ${edgeLine(edge, names)}`, `Connection id: ${edge.id}`);
    if (edge.tooltip?.trim()) lines.push(`Existing note (tooltip): ${quoteText(edge.tooltip.trim())}`);
    for (const [role, id] of [['From', edge.src], ['To', edge.dst]] as const) {
      const shape = board.diagram.shapes.find(item => item.id === id);
      lines.push(`${role}: ${quoteText(names.get(id) ?? id)} (id: ${id}${shape?.type ? `, shape: ${shape.type}` : ''})`);
    }
    const parallel = board.diagram.connections.filter(item => item !== edge && (item.src === edge.src && item.dst === edge.dst || item.src === edge.dst && item.dst === edge.src));
    if (parallel.length) lines.push(`Other connections between the same shapes:\n${list(parallel, item => edgeLine(item, names))}`);
  } else {
    const shape = board.diagram.shapes.find(item => item.id === target.id)!;
    lines.push(`Focused element: ${kind}`, `Label: ${quoteText(names.get(shape.id)!)}`, `Shape id: ${shape.id}`);
    if (shape.type) lines.push(`Shape type: ${shape.type}`);
    if (shape.tooltip?.trim()) lines.push(`Existing note (tooltip): ${quoteText(shape.tooltip.trim())}`);
    const parent = parentId(shape.id);
    if (parent) lines.push(`Inside container: ${quoteText(names.get(parent) ?? parent)} (id: ${parent})`);
    if (kind === 'container') {
      const children = board.diagram.shapes.filter(item => isChild(item.id, shape.id));
      lines.push(`Contains:\n${list(children, item => `${quoteText(names.get(item.id)!)} (id: ${item.id})`)}`);
    }
    const incoming = board.diagram.connections.filter(edge => edge.dst === shape.id);
    const outgoing = board.diagram.connections.filter(edge => edge.src === shape.id);
    lines.push(`Incoming connections:\n${list(incoming, edge => edgeLine(edge, names))}`,
      `Outgoing connections:\n${list(outgoing, edge => edgeLine(edge, names))}`);
    link = shape.link ?? '';
  }
  if (link) {
    const href = classifyHref(link);
    const detail = 'target' in href ? boards.get(href.target) : undefined;
    if (detail) lines.push(`Opens detail board: ${breadcrumb(detail.id, boards, options.names).join(' › ')} (id: ${detail.id})`, boardSummary(detail));
    else if (href.kind === 'file') {
      const path = options.resolveFile?.(link);
      const text = path !== undefined ? options.files?.[path] : undefined;
      const budget = options.budget ?? FOCUS_FILE_BUDGET;
      if (text === undefined) lines.push(`Opens another diagram file: ${link} (its source is not available here)`);
      else if (text.length > budget) lines.push(`Opens another diagram file: ${path} (too large to include; ${text.length} characters)`);
      else lines.push(`Opens another diagram file: ${path}`, `<linked-file path=${quoteText(path!)}>\n${text}\n</linked-file>`);
    } else lines.push(`Links to: ${link}`);
  }
  return lines.join('\n');
}

/** One-click starter questions for a learner, by what they clicked. */
export function starterQuestions(kind: FocusKind): string[] {
  if (kind === 'connection') return ['Why does it connect here?', 'What passes along this connection?', 'What if this connection fails?', 'Quiz me on this'];
  if (kind === 'container') return ['Explain this group', 'How do its parts work together?', 'What comes in and goes out?', 'Quiz me on this'];
  return ['Explain this', 'Why is it here?', 'What if this fails?', 'Quiz me on this'];
}
