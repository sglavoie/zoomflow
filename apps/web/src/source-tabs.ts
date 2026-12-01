/** The tabs above a pane's source: the D2 editor, the AI panel and lint options. One panel shows at a
 * time, so each one can use the pane's full height. State lives in the DOM, so any module holding the
 * pane's root can switch tabs without wiring. */
export type SourceTab = 'source' | 'ai' | 'lint';

/** Fired on a panel each time its tab is selected. */
export const SOURCE_TAB_SHOWN = 'zf-source-tab-shown';

const tabsOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLButtonElement>('[data-part="source-tabs"] [role="tab"]')];
const panelOf = (root: HTMLElement, tab: HTMLButtonElement) => root.querySelector<HTMLElement>(`#${CSS.escape(tab.getAttribute('aria-controls')!)}`)!;

/** Show one tab's panel; `focus` moves keyboard focus to its tab. */
export function showSourceTab(root: HTMLElement, name: SourceTab, focus = false) {
  for (const tab of tabsOf(root)) {
    const selected = tab.dataset.tab === name;
    const panel = panelOf(root, tab);
    const wasHidden = panel.hidden;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    panel.hidden = !selected;
    if (selected && focus) tab.focus();
    if (selected && wasHidden) panel.dispatchEvent(new Event(SOURCE_TAB_SHOWN));
  }
}

export function setupSourceTabs(root: HTMLElement) {
  const list = root.querySelector<HTMLElement>('[data-part="source-tabs"]')!;
  list.addEventListener('click', event => {
    const tab = (event.target as Element).closest<HTMLButtonElement>('[role="tab"]');
    if (tab) showSourceTab(root, tab.dataset.tab as SourceTab);
  });
  list.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const tabs = tabsOf(root);
    const current = tabs.findIndex(tab => tab.getAttribute('aria-selected') === 'true');
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : (current + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    showSourceTab(root, tabs[next].dataset.tab as SourceTab, true);
  });
}
