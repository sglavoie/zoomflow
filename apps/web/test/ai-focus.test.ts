import { expect, it } from 'vitest';
import { boardBlocks, indexBoards } from '@zoomflow/core';
import { breadcrumb, describeFocus, focusKind, focusTitle, starterQuestions } from '../src/ai-focus';
import { boardSites, shapeKey } from '../src/board-model';
import { quote } from '../src/flow-model';
import { compile } from './board-model-helpers';

const source = `cart: Cart
pay: Payment {
  card: Card
  wallet: Wallet
}
ship: Shipping
cart -> pay: checkout
pay -> ship: paid
ship -> cart: return {tooltip: Old note}
pay.link: layers.pay
layers: {
  pay: {
    auth: Authorize
    capture: Capture
    auth -> capture
  }
}
`;

async function boards() {
  const compiled = await compile(source);
  return { compiled, boards: indexBoards(compiled.diagram) };
}

it('describes a shape with its neighbours, container and detail board', async () => {
  const { boards: all } = await boards();
  const pay = { kind: 'shape' as const, board: 'root', id: 'pay' };
  expect(focusKind(pay, all)).toBe('container');
  expect(focusTitle(pay, all)).toBe('Payment');
  const text = describeFocus(pay, all, { names: new Map([['root', 'Orders'], ['root.layers.pay', 'Payment']]) })!;
  expect(text).toContain('Board path (breadcrumb): Orders');
  expect(text).toContain('Focused element: container');
  expect(text).toContain('"Card" (id: pay.card)');
  expect(text).toContain('Incoming connections:\n  - "Cart" -> "Payment" (label: "checkout")');
  expect(text).toContain('Outgoing connections:\n  - "Payment" -> "Shipping" (label: "paid")');
  expect(text).toContain('Opens detail board: Orders › Payment (id: root.layers.pay)');
  expect(text).toContain('"Authorize" -> "Capture"');

  const card = { kind: 'shape' as const, board: 'root', id: 'pay.card' };
  expect(focusKind(card, all)).toBe('shape');
  expect(describeFocus(card, all)).toContain('Inside container: "Payment" (id: pay)');
  expect(breadcrumb('root.layers.pay', all)).toEqual(['Root', 'pay']);
  expect(starterQuestions('container')[0]).toBe('Explain this group');
});

it('describes a connection and its ends, and nothing for a missing target', async () => {
  const { boards: all } = await boards();
  const edge = all.get('root')!.diagram.connections.find(item => item.src === 'ship')!;
  const target = { kind: 'connection' as const, board: 'root', id: edge.id };
  expect(focusTitle(target, all)).toBe('Shipping → Cart');
  const text = describeFocus(target, all)!;
  expect(text).toContain('Focused element: connection');
  expect(text).toContain('Existing note (tooltip): "Old note"');
  expect(text).toContain('From: "Shipping" (id: ship');
  expect(describeFocus({ kind: 'shape', board: 'root', id: 'gone' }, all)).toBeUndefined();
  expect(starterQuestions('connection')).toContain('Why does it connect here?');
});

it('includes a linked file within its budget', async () => {
  const compiled = await compile('a: A\na.link: ./detail.d2\n');
  const all = indexBoards(compiled.diagram);
  const target = { kind: 'shape' as const, board: 'root', id: 'a' };
  const resolveFile = () => 'detail.d2';
  expect(describeFocus(target, all, { files: { 'detail.d2': 'x -> y' }, resolveFile })).toContain('<linked-file path="detail.d2">\nx -> y\n</linked-file>');
  expect(describeFocus(target, all, { files: { 'detail.d2': 'x -> y' }, resolveFile, budget: 3 })).toContain('too large to include');
  expect(describeFocus(target, all)).toContain('its source is not available here');
});

it('pins a note as a tooltip on shapes, connections and detail-board shapes', async () => {
  const { compiled, boards: all } = await boards();
  const sites = boardSites(source, boardBlocks(compiled.graph, source, compiled.inputPath), all);
  const edge = all.get('root')!.diagram.connections.find(item => item.src === 'cart')!;
  let next = sites.append('root', `${shapeKey('pay.card')}.tooltip: ${quote('Cards are "charged" here; costs $5')}`);
  next = boardSites(next, boardBlocks((await compile(next)).graph, next, 'index.d2'), indexBoards((await compile(next)).diagram))
    .append('root', `${edge.id}.tooltip: ${quote('Checkout starts payment')}`);
  const again = await compile(next);
  const root = indexBoards(again.diagram).get('root')!.diagram;
  expect(root.shapes.find(shape => shape.id === 'pay.card')!.tooltip).toBe('Cards are "charged" here; costs $5');
  expect(root.connections.find(item => item.id === edge.id)!.tooltip).toBe('Checkout starts payment');

  const layered = boardSites(source, boardBlocks(compiled.graph, source, compiled.inputPath), all).append('root.layers.pay', `auth.tooltip: ${quote('Checks the card')}`);
  const detail = indexBoards((await compile(layered)).diagram).get('root.layers.pay')!.diagram;
  expect(detail.shapes.find(shape => shape.id === 'auth')!.tooltip).toBe('Checks the card');
});
