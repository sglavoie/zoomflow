import { D2 } from '@d2lang/d2';
import { expect, it } from 'vitest';
import { separateConnectionLabels } from '../src/connection-labels';

it('separates rendered multiline labels on a nested board and preserves the routed paths', async () => {
  const d2 = new D2();
  try {
    const source = String.raw`layers.detail: {
      direction: right
      box: {
        n3 -> n5: line0\nmore text
        n0 -> n5: line1\nmore text
        n2 -> n0: line2\nmore text
        n0 -> n5: line3\nmore text
        n5 -> n2: line4\nmore text
        n2 -> n3: line5\nmore text
        n3 -> n4: line6\nmore text
      }
    }`;
    const { diagram, graph, renderOptions } = await d2.compile(source, { layout: 'elk' });
    const render = () => d2.render(diagram, { ...renderOptions, target: 'layers.detail' });
    // D2 cuts a rectangle around each measured label in the SVG's connection mask.
    const boxes = (svg: string) => [...svg.matchAll(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)" fill="black"/g)]
      .map(match => match.slice(1).map(Number));
    const collisions = (rects: number[][]) => rects.filter(([x, y, w, h], i) => rects.slice(0, i).some(
      ([x2, y2, w2, h2]) => x < x2 + w2 && x2 < x + w && y < y2 + h2 && y2 < y + h));
    const before = await render();
    expect(boxes(before)).toHaveLength(7);
    expect(collisions(boxes(before)).length).toBeGreaterThan(0);
    separateConnectionLabels(diagram, graph);
    const after = await render();
    expect(boxes(after)).toHaveLength(7);
    expect(collisions(boxes(after))).toHaveLength(0);
    const paths = (svg: string) => svg.match(/<path d="[^"]+"/g);
    expect(paths(after)).toEqual(paths(before));
  } finally { await d2.dispose(); }
});
