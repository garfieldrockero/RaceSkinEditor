// Pestañas de la columna derecha (patrón ARIA «tabs» con activación automática).

// createSideTabs(tablist) -> { show(name), current() }
//   Cada botón lleva data-tab="<name>" y aria-controls con el id de su panel.
export function createSideTabs(tablist) {
  const tabs = [...tablist.querySelectorAll('[role="tab"]')];

  function show(name) {
    if (!tabs.some((tab) => tab.dataset.tab === name)) return;
    for (const tab of tabs) {
      const active = tab.dataset.tab === name;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !active;
    }
  }

  for (const tab of tabs) tab.addEventListener('click', () => show(tab.dataset.tab));

  tablist.addEventListener('keydown', (event) => {
    const at = tabs.indexOf(document.activeElement);
    if (at < 0) return;
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length];
    show(next.dataset.tab);
    next.focus();
  });

  return {
    show,
    current: () => tabs.find((tab) => tab.getAttribute('aria-selected') === 'true')?.dataset.tab,
  };
}
