// setViewMode(viewport, mode)
export function setViewMode(viewport, mode) {
  if (mode !== '3d' && mode !== '2d' && mode !== 'split') return;
  viewport.dataset.view = mode;
  for (const btn of viewport.querySelectorAll('[data-view-mode]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.viewMode === mode));
  }
}

export function bindViewport(viewport, handlers) {
  for (const btn of viewport.querySelectorAll('[data-view-mode]')) {
    btn.addEventListener('click', () => handlers.onMode(btn.dataset.viewMode));
  }
  for (const btn of viewport.querySelectorAll('[data-preset]')) {
    btn.addEventListener('click', () => handlers.onPreset(btn.dataset.preset));
  }
}
