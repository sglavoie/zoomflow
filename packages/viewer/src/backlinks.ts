/** One element that links to the board on view: its label, the board it is on and, from another file, that file. */
export type BacklinkItem = { label: string; origin: string; file?: string; connection?: boolean; activate: () => void };
/** What links to `board`; `pending` says what is still being checked, `note` what could not be. */
export type BacklinkState = { board: string; items: readonly BacklinkItem[]; pending?: string; note?: string };

/** A count beside the breadcrumbs that opens the list of elements linking to the board on view.
 * Self-contained so the same control ships in offline HTML. */
export function setupBacklinks(container: HTMLElement) {
  const events = new AbortController();
  const options = { signal: events.signal };
  container.className = 'zf-backlinks';
  container.hidden = true;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'zf-backlinks-toggle';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.title = 'What links here?';
  const count = document.createElement('span');
  const noun = document.createElement('span');
  noun.className = 'zf-backlinks-noun';
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('class', 'ui-icon');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  // An arrow turning back: links that arrive here.
  icon.innerHTML = '<path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 5 5v6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>';
  toggle.append(icon, count, noun);
  const panel = document.createElement('div');
  panel.className = 'zf-backlinks-panel';
  panel.id = `zf-backlinks-${Math.random().toString(36).slice(2)}`;
  panel.setAttribute('role', 'group');
  panel.hidden = true;
  toggle.setAttribute('aria-controls', panel.id);
  const heading = document.createElement('p');
  heading.className = 'zf-backlinks-heading';
  const list = document.createElement('ul');
  const status = document.createElement('p');
  status.className = 'zf-backlinks-status';
  panel.append(heading, list, status);
  container.append(toggle, panel);
  const buttons = () => [...list.querySelectorAll('button')];
  function close(focus = false) {
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    if (focus) toggle.focus({ preventScroll: true });
  }
  function position() {
    if (panel.hidden) return;
    const bounds = toggle.getBoundingClientRect();
    panel.style.left = `${Math.max(8, Math.min(bounds.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = `${bounds.bottom + 6}px`;
    panel.style.maxHeight = `${Math.max(120, innerHeight - bounds.bottom - 14)}px`;
  }
  toggle.onclick = () => {
    if (!panel.hidden) return close();
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    position();
    (buttons()[0] ?? panel).focus({ preventScroll: true });
  };
  panel.tabIndex = -1;
  document.addEventListener('click', (event) => {
    if (event.target instanceof Node && !container.contains(event.target)) close();
  }, options);
  container.addEventListener('focusout', (event) => {
    const next = event.relatedTarget;
    if (!panel.hidden && next instanceof Node && !container.contains(next)) close();
  }, options);
  container.addEventListener('keydown', (event) => {
    if (panel.hidden) return;
    // Escape and Backspace close the list here rather than leave the board.
    if (event.key === 'Escape' || event.key === 'Backspace') { event.preventDefault(); event.stopPropagation(); close(true); return; }
    const items = buttons();
    const index = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? (index + 1) % items.length
      : event.key === 'ArrowUp' ? (index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length)
      : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : undefined;
    if (next !== undefined && items.length) { event.preventDefault(); items[next].focus(); }
  }, options);
  window.addEventListener('resize', position, options);
  return {
    element: container,
    /** Show what links to the board on view; undefined hides the control. */
    render(state?: BacklinkState) {
      container.hidden = !state;
      if (!state) { close(); return; }
      const focused = buttons().indexOf(document.activeElement as HTMLButtonElement);
      const total = state.items.length;
      count.textContent = total ? String(total) : 'No';
      noun.textContent = total === 1 ? ' backlink' : ' backlinks';
      toggle.toggleAttribute('data-empty', !total);
      toggle.setAttribute('aria-busy', String(Boolean(state.pending)));
      toggle.setAttribute('aria-label', `${total || 'No'} ${total === 1 ? 'backlink' : 'backlinks'} to ${state.board}${state.pending ? ', still checking' : ''}`);
      panel.setAttribute('aria-label', `Backlinks to ${state.board}`);
      heading.textContent = total ? `Linked from ${total === 1 ? '1 place' : `${total} places`}` : 'Nothing links to this board yet.';
      list.replaceChildren(...state.items.map((item) => {
        const row = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        const label = document.createElement('strong');
        label.textContent = item.label;
        const origin = document.createElement('small');
        origin.textContent = [item.connection ? 'Connection' : '', item.origin, item.file ?? ''].filter(Boolean).join(' · ');
        button.append(label, origin);
        button.onclick = () => { close(); item.activate(); };
        row.append(button);
        return row;
      }));
      status.textContent = [state.pending, state.note].filter(Boolean).join(' ');
      status.hidden = !status.textContent;
      if (focused >= 0) (buttons()[Math.min(focused, total - 1)] ?? panel).focus({ preventScroll: true });
      position();
    },
    destroy() { events.abort(); container.remove(); },
  };
}
