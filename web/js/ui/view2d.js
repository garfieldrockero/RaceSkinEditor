// Vista 2D: la textura compuesta con las guías encima, con zoom y desplazamiento.
import { token } from './dom.js';

const MIN_SCALE = 0.05;
const MAX_SCALE = 16;
const PAN_STEP = 48;

// createView2D(canvas, { getScene, onZoom(scale), onUV(uv) })
//   getScene() -> { size, source: canvas, overlays: [{ image, alpha }] } | null
// scale: píxeles CSS por píxel de plantilla.
export function createView2D(canvas, { getScene, onZoom, onUV }) {
  const ctx = canvas.getContext('2d');
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let fitted = true; // mientras no se toque el zoom, se reajusta al cambiar de tamaño
  let frame = 0;
  let drag = null;

  function applyFit() {
    const scene = getScene();
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!scene || !w || !h) return;
    scale = (Math.min(w, h) / scene.size) * 0.94;
    tx = (w - scene.size * scale) / 2;
    ty = (h - scene.size * scale) / 2;
    onZoom(scale);
  }

  function draw() {
    frame = 0;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return; // panel oculto
    if (fitted) applyFit();
    const dpr = window.devicePixelRatio || 1;
    const bw = Math.round(w * dpr);
    const bh = Math.round(h * dpr);
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, bw, bh);
    const scene = getScene();
    if (!scene) return;
    const side = scene.size * scale;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = scale < 3; // muy ampliado se ven los píxeles
    ctx.drawImage(scene.source, tx, ty, side, side);
    for (const { image, alpha } of scene.overlays) {
      ctx.globalAlpha = alpha;
      ctx.drawImage(image, tx, ty, side, side);
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = token('--border-strong');
    ctx.lineWidth = 1;
    ctx.strokeRect(tx - 0.5, ty - 0.5, side + 1, side + 1);
  }

  function requestDraw() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  // Zoom manteniendo fijo el punto (cx, cy), en píxeles CSS del canvas.
  function zoomBy(factor, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2) {
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor));
    tx = cx - ((cx - tx) * next) / scale;
    ty = cy - ((cy - ty) * next) / scale;
    scale = next;
    fitted = false;
    onZoom(scale);
    requestDraw();
  }

  function fit() {
    fitted = true;
    requestDraw();
  }

  function panBy(dx, dy) {
    tx += dx;
    ty += dy;
    fitted = false;
    requestDraw();
  }

  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    zoomBy(Math.exp(-delta * 0.0015), event.offsetX, event.offsetY);
  }, { passive: false });

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 && event.button !== 1) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.classList.add('is-dragging');
  });

  canvas.addEventListener('pointermove', (event) => {
    if (drag && drag.id === event.pointerId) {
      panBy(event.clientX - drag.x, event.clientY - drag.y);
      drag.x = event.clientX;
      drag.y = event.clientY;
    }
    const scene = getScene();
    if (!scene) return;
    const u = (event.offsetX - tx) / (scene.size * scale);
    const v = (event.offsetY - ty) / (scene.size * scale);
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) onUV({ u, v });
  });

  const endDrag = () => {
    drag = null;
    canvas.classList.remove('is-dragging');
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);

  canvas.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const moves = {
      ArrowLeft: [PAN_STEP, 0], ArrowRight: [-PAN_STEP, 0], ArrowUp: [0, PAN_STEP], ArrowDown: [0, -PAN_STEP],
    };
    if (Object.hasOwn(moves, event.key)) panBy(...moves[event.key]);
    else if (event.key === '+') zoomBy(1.25);
    else if (event.key === '-') zoomBy(0.8);
    else if (event.key === '0') fit();
    else return;
    event.preventDefault();
  });

  new ResizeObserver(requestDraw).observe(canvas);

  return { requestDraw, zoomBy, fit };
}
