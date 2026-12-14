import type { Connection, Diagram, Graph, Point } from '@d2lang/d2';

type Box = { x: number; y: number; width: number; height: number };

function overlaps(a: Box, b: Box) {
  const gap = 4;
  return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap
    && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
}

/** D2 centers the measured text box at a fraction of the route's total length. */
function labelOnRoute(edge: Connection, fixed: boolean) {
  if (!edge.label || !edge.labelWidth || !edge.labelHeight ||
    !['INSIDE_MIDDLE_CENTER', 'UNLOCKED_MIDDLE'].includes(edge.labelPosition)) return;
  const route: Point[] = edge.route;
  let total = 0;
  const segments = route.slice(1).map((end, i) => {
    const start = route[i];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    total += length;
    return { start, end, length, until: total };
  }).filter(segment => segment.length > 0);
  if (!segments.length) return;
  function boxAt(fraction: number): Box {
    const distance = total * fraction;
    const { start, end, length, until } = segments.find(segment => segment.until >= distance) ?? segments[segments.length - 1];
    const t = 1 - (until - distance) / length;
    return {
      x: start.x + (end.x - start.x) * t - edge.labelWidth / 2,
      y: start.y + (end.y - start.y) * t - edge.labelHeight / 2,
      width: edge.labelWidth, height: edge.labelHeight,
    };
  }
  const centered = edge.labelPosition === 'INSIDE_MIDDLE_CENTER';
  return { edge, boxAt, box: boxAt(centered ? 0.5 : edge.labelPercentage), movable: centered && !fixed && !edge.isCurve };
}

export function prepareConnections(board: Diagram, graph: Graph | undefined, lightConnectors: boolean) {
  for (const kind of ['layers', 'scenarios', 'steps'] as const) {
    for (const [i, child] of (board[kind] ?? []).entries()) if (child) prepareConnections(child, graph?.[kind]?.[i], lightConnectors);
  }
  // D2's -> glob matches either one-way operator, independent of custom arrowheads.
  if (lightConnectors && graph) {
    for (const [i, edge] of board.connections.entries()) {
      const raw = graph.edges[i];
      if (!raw?.attributes || raw.src_arrow === raw.dst_arrow) continue;
      edge.strokeWidth = 1;
      raw.attributes.style.strokeWidth = { value: '1' };
    }
  }
  if (board.connections.length < 2) return;
  const labels = board.connections.map((edge, i) => labelOnRoute(edge, Boolean(graph?.edges[i]?.attributes?.labelPosition)))
    .filter(label => label !== undefined);
  // Reserve every original box before moving anything, including labels later in drawing order.
  for (const label of labels) {
    const collides = (box: Box) => labels.some(other => other !== label && overlaps(box, other.box));
    if (!label.movable || !collides(label.box)) continue;
    const { edge } = label;
    const obstacles = board.shapes.filter(shape => !edge.src.startsWith(`${shape.id}.`) && !edge.dst.startsWith(`${shape.id}.`))
      .map(shape => ({ ...shape.pos, width: shape.width, height: shape.height }));
    // Try positions nearest the midpoint first, keeping the label on its own connection.
    for (const fraction of [0.45, 0.55, 0.4, 0.6, 0.35, 0.65, 0.3, 0.7, 0.25, 0.75, 0.2, 0.8, 0.15, 0.85, 0.1, 0.9, 0.05, 0.95]) {
      const box = label.boxAt(fraction);
      if (collides(box) || obstacles.some(shape => overlaps(box, shape))) continue;
      edge.labelPosition = 'UNLOCKED_MIDDLE';
      edge.labelPercentage = fraction;
      label.box = box;
      break;
    }
  }
}
