// setViewMode(viewport, mode)
export function setViewMode(viewport, mode) {
  if (mode !== '3d' && mode !== '2d' && mode !== 'split') return;
  viewport.dataset.view = mode;
  for (const btn of viewport.querySelectorAll('[data-view-mode]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.viewMode === mode));
  }
}

const ORBIT_STEP = 15; // grados
const ORBIT_FINE_STEP = 5; // con Mayús
const ZOOM_STEP = 1.2;
// Flecha -> hacia dónde va la cámara: [acimut, polar].
const ORBIT_KEYS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

// Teclado del lienzo 3D: flechas giran, más y menos acercan y alejan, cero vuelve a tres cuartos.
export function bindOrbitKeys(canvas, getViewer) {
  canvas.addEventListener('keydown', (event) => {
    const viewer = getViewer();
    if (!viewer || event.ctrlKey || event.metaKey || event.altKey) return;
    if (Object.hasOwn(ORBIT_KEYS, event.key)) {
      const step = event.shiftKey ? ORBIT_FINE_STEP : ORBIT_STEP;
      const [azimuth, polar] = ORBIT_KEYS[event.key];
      viewer.orbitBy(azimuth * step, polar * step);
    } else if (event.key === '+') viewer.zoomBy(ZOOM_STEP);
    else if (event.key === '-') viewer.zoomBy(1 / ZOOM_STEP);
    else if (event.key === '0') viewer.setView('3q');
    else return;
    event.preventDefault();
  });
}

export function bindViewport(viewport, handlers) {
  for (const btn of viewport.querySelectorAll('[data-view-mode]')) {
    btn.addEventListener('click', () => handlers.onMode(btn.dataset.viewMode));
  }
  for (const btn of viewport.querySelectorAll('[data-preset]')) {
    btn.addEventListener('click', () => handlers.onPreset(btn.dataset.preset));
  }
}
