/** What the quiz draws on the canvas: blank labels with a shimmer placeholder, the letters the learner is typing, a
 * spotlight on the shapes a question is about, numbered shapes to pick, and the marks an answer leaves. Every helper
 * here is idempotent, so the quiz can paint again after the canvas redraws. */

const SVG = 'http://www.w3.org/2000/svg';
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The element that carries a shape's classes and motion: its link when it has one, as the walkthrough marks it. */
export const outerOf = (node: SVGElement) => (node.closest('a') ?? node) as SVGGraphicsElement;

/** The drawn shape a click or key landed on, if any. */
export function shapeNodeAt(target: EventTarget | null): SVGElement | null {
  if (!(target instanceof Element)) return null;
  return target.closest<SVGElement>('[data-shape-id]') ?? target.closest('a')?.querySelector<SVGElement>('[data-shape-id]') ?? null;
}

const onBoard = (board: string, own: string | undefined) => !own || own === board;

export function shapeNodes(stage: HTMLElement, board: string) {
  return [...stage.querySelectorAll<SVGGraphicsElement>('[data-shape-id]')].filter(node => onBoard(board, node.dataset.shapeBoard));
}
export function edgeNodes(stage: HTMLElement, board: string) {
  return [...stage.querySelectorAll<SVGGraphicsElement>('[data-connection-id]')].filter(node => onBoard(board, node.dataset.connectionBoard));
}

const labelTexts = (node: SVGElement) => [...node.querySelectorAll<SVGTextElement>(':scope > text, :scope > a > text')];

/** Draw a soft bar where each hidden label would be, so a blank shape reads as a question rather than a gap. */
export function placeholders(node: SVGElement, show: boolean) {
  const existing = node.querySelectorAll('.zf-quiz-placeholder');
  if (!show) { for (const bar of existing) bar.remove(); return; }
  if (existing.length) return;
  for (const text of labelTexts(node)) {
    let box: DOMRect;
    try { box = text.getBBox(); } catch { continue; }
    if (!box.width || !box.height) continue;
    const bar = document.createElementNS(SVG, 'rect');
    const height = Math.max(6, box.height * .62);
    bar.setAttribute('class', 'zf-quiz-placeholder');
    bar.setAttribute('aria-hidden', 'true');
    bar.setAttribute('x', String(box.x));
    bar.setAttribute('y', String(box.y + (box.height - height) / 2));
    bar.setAttribute('width', String(box.width));
    bar.setAttribute('height', String(height));
    bar.setAttribute('rx', String(height / 2));
    if (text.hasAttribute('transform')) bar.setAttribute('transform', text.getAttribute('transform')!);
    // Remember where the label sits and how it is set, for the letters the learner types.
    const style = getComputedStyle(text);
    bar.dataset.fontSize = style.fontSize;
    bar.dataset.fontFamily = style.fontFamily;
    bar.dataset.fontWeight = style.fontWeight;
    text.before(bar);
  }
}

/** Show what the learner is typing inside the blank shape, in the label's own type. */
export function typed(stage: HTMLElement, node: SVGElement | undefined, value: string) {
  for (const typing of stage.querySelectorAll('[data-quiz-typing]')) typing.removeAttribute('data-quiz-typing');
  for (const old of stage.querySelectorAll('.zf-quiz-typed')) if (!node?.contains(old) || !value) old.remove();
  if (!node) return;
  node.toggleAttribute('data-quiz-typing', Boolean(value));
  if (!value) return;
  const bar = node.querySelector<SVGRectElement>('.zf-quiz-placeholder');
  if (!bar) return;
  let text = node.querySelector<SVGTextElement>(':scope .zf-quiz-typed');
  if (!text) {
    text = document.createElementNS(SVG, 'text');
    text.setAttribute('class', 'zf-quiz-typed');
    text.setAttribute('aria-hidden', 'true');
    text.setAttribute('text-anchor', 'middle');
    text.setAttribute('dominant-baseline', 'central');
    if (bar.hasAttribute('transform')) text.setAttribute('transform', bar.getAttribute('transform')!);
    Object.assign(text.style, { fontSize: bar.dataset.fontSize ?? '', fontFamily: bar.dataset.fontFamily ?? '', fontWeight: bar.dataset.fontWeight ?? '' });
    bar.after(text);
  }
  text.setAttribute('x', String(Number(bar.getAttribute('x')) + Number(bar.getAttribute('width')) / 2));
  text.setAttribute('y', String(Number(bar.getAttribute('y')) + Number(bar.getAttribute('height')) / 2));
  text.textContent = value;
}

/** A small numbered disc on a shape that can be picked, matching the option's key. */
export function badge(node: SVGGraphicsElement, number: number | undefined) {
  const old = node.querySelector(':scope > .zf-quiz-badge');
  if (number === undefined) { old?.remove(); return; }
  if (old?.getAttribute('data-number') === String(number)) return;
  old?.remove();
  let box: DOMRect;
  try { box = node.getBBox(); } catch { return; }
  const group = document.createElementNS(SVG, 'g');
  group.setAttribute('class', 'zf-quiz-badge');
  group.setAttribute('aria-hidden', 'true');
  group.setAttribute('data-number', String(number));
  const radius = 11;
  const circle = document.createElementNS(SVG, 'circle');
  circle.setAttribute('cx', String(box.x + 2));
  circle.setAttribute('cy', String(box.y + 2));
  circle.setAttribute('r', String(radius));
  const text = document.createElementNS(SVG, 'text');
  text.setAttribute('x', String(box.x + 2));
  text.setAttribute('y', String(box.y + 2));
  text.setAttribute('text-anchor', 'middle');
  text.setAttribute('dominant-baseline', 'central');
  text.textContent = String(number);
  group.append(circle, text);
  node.append(group);
}

function animate(element: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
  if (reducedMotion()) return;
  element.animate(frames, options);
}

/** Shake a shape side to side: that one is not it. */
export function shake(node: SVGElement) {
  const element = outerOf(node);
  const base = getComputedStyle(element).transform;
  const at = (x: number) => ({ transform: `${base === 'none' ? '' : base} translateX(${x}px)` });
  animate(element, [at(0), at(-7), at(6), at(-4), at(2), at(0)], { duration: 380, easing: 'ease-out' });
}

/** A short lift on a shape the learner got right, or whose label just came back. */
export function pop(node: SVGElement) {
  const element = outerOf(node);
  if (getComputedStyle(element).transform !== 'none') return;
  element.style.transformBox = 'fill-box';
  element.style.transformOrigin = 'center';
  animate(element, [{ transform: 'scale(1)' }, { transform: 'scale(1.07)', offset: .4 }, { transform: 'scale(1)' }],
    { duration: 420, easing: 'cubic-bezier(.2,.75,.25,1)' });
}

/** Fade a label back in where its placeholder was. */
export function revealLabel(node: SVGElement) {
  for (const text of labelTexts(node)) animate(text, [{ opacity: 0, filter: 'blur(3px)' }, { opacity: 1, filter: 'blur(0)' }], { duration: 360, easing: 'ease-out' });
}

/** Run a bright stroke along a connection, from its start to its end, as the walkthrough does. */
export function pulseEdge(edge: SVGElement | undefined, reverse: boolean) {
  if (!edge || reducedMotion()) return;
  const path = edge.querySelector<SVGPathElement>('path.connection');
  if (!path) return;
  let length = 0;
  try { length = path.getTotalLength(); } catch { return; }
  if (!length) return;
  const overlay = document.createElementNS(SVG, 'path');
  overlay.setAttribute('d', path.getAttribute('d')!);
  if (path.hasAttribute('transform')) overlay.setAttribute('transform', path.getAttribute('transform')!);
  overlay.setAttribute('class', 'zf-edge-pulse zf-quiz-pulse');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.strokeDasharray = `${length * .22} ${length}`;
  path.after(overlay);
  const run = overlay.animate([{ strokeDashoffset: length * .22 }, { strokeDashoffset: -length }],
    { duration: 650, easing: 'ease-in-out', iterations: 2, direction: reverse ? 'reverse' : 'normal' });
  run.onfinish = run.oncancel = () => overlay.remove();
}

/** Stop any connection pulse still running from the last answer. */
export function clearPulses(stage: HTMLElement) {
  for (const overlay of stage.querySelectorAll('.zf-quiz-pulse')) { for (const run of overlay.getAnimations()) run.cancel(); overlay.remove(); }
}

/** A title card over the canvas as the quiz arrives on a board. */
export function boardTitle(stage: HTMLElement, title: string, detail: string) {
  const area = stage.parentElement;
  if (!area) return;
  area.querySelector('.zf-quiz-title')?.remove();
  const card = document.createElement('div');
  card.className = 'zf-quiz-title';
  card.setAttribute('aria-hidden', 'true');
  const small = document.createElement('span');
  small.textContent = detail;
  const name = document.createElement('strong');
  name.textContent = title;
  card.append(small, name);
  // Low on the canvas, clear of the shapes the camera frames.
  card.style.left = `${stage.offsetLeft + stage.offsetWidth / 2}px`;
  card.style.top = `${stage.offsetTop + stage.offsetHeight - 16}px`;
  area.append(card);
  setTimeout(() => card.remove(), reducedMotion() ? 1200 : 2000);
}
