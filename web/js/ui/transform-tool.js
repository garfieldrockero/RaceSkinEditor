// Herramienta «Seleccionar» sobre la vista 2D: enlaza el puntero y el teclado con
// editor/hittest.js y editor/transform.js, y dibuja la caja de selección (que no va al TGA).

import { layerBox, containsPoint, hitTest, rotateVec } from '../editor/hittest.js';
import { movePatch, scalePatch, rotatePatch } from '../editor/transform.js';
import { snapLines, snapMove } from '../editor/snap.js';
import { withPieceLines } from '../editor/parts.js';
import { token } from './dom.js';
import { isLocked } from './aspect-lock.js';

// Medidas en píxeles CSS de la pantalla.
const HANDLE_SIZE = 10;
const HANDLE_HIT = 16; // radio: zona de 32 px
const ROTATE_STEM = 28;
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const READOUT_HEIGHT = 22;
const READOUT_PAD = 8;
const READOUT_GAP = 16;
const READOUT_MARGIN = 4;

let snapGuides = [];

// Texto de la etiqueta de medida: escalar, girar o mover.
export function readoutText(kind, values) {
  if (kind === 'scale') return `${Math.round(values.w)} × ${Math.round(values.h)} px`;
  if (kind === 'rotate') return `${((Math.round(values.rotation) % 360) + 360) % 360}°`;
  if (kind === 'move') return `X ${Math.round(values.x)} · Y ${Math.round(values.y)}`;
  return '';
}

// createTransformTool(api) -> { setTool(id), getTool(), down, cursorFor, key, drawOverlay }
//   api = {
//     isReady(), getLayers() (de abajo arriba), getSelected(), getAssets(),
//     select(id|null), patch(id, props, gesture) -> boolean, undo(), say(message), measureText(props),
//     getSize(), getMirrorAxis(), getParts() (parts.json o null), redraw?(),
//   }
//   tool: 'select' | 'pan'
//   view = { toDoc(sx, sy) -> {x, y}, toScreen(x, y) -> {x, y}, scale() }
export function createTransformTool(api) {
  let tool = 'select';
  let gestureCount = 0;
  let nudgeKey = '';
  let active = null; // 'scale' | 'rotate' | 'move' | null

  const context = () => ({ measureText: api.measureText, assets: api.getAssets() });
  const boxOf = (layer) => layerBox(layer, context());
  const movable = (layer) => Boolean(layer) && !layer.locked && layer.visible && movePatch(layer, 0, 0) !== null;

  // Esquinas y asa de giro de la caja, en coordenadas de pantalla.
  function handlesOf(box, view) {
    const at = (lx, ly) => {
      const offset = rotateVec(lx, ly, box.rotation);
      return view.toScreen(box.cx + offset.x, box.cy + offset.y);
    };
    const corners = CORNERS.map(([sx, sy]) => ({ sx, sy, ...at((sx * box.w) / 2, (sy * box.h) / 2) }));
    const top = at(0, -box.h / 2);
    const up = rotateVec(0, -ROTATE_STEM, box.rotation);
    return { corners, top, rotate: { x: top.x + up.x, y: top.y + up.y } };
  }

  function handleAt(screen, point, view) {
    const layer = api.getSelected();
    if (tool !== 'select' || !layer || layer.locked || !layer.visible) return null;
    const box = boxOf(layer);
    if (!box) return null;
    const handles = handlesOf(box, view);
    const near = (p, radius) => Math.hypot(p.x - screen.x, p.y - screen.y) <= radius;
    if (near(handles.rotate, HANDLE_HIT)) return { kind: 'rotate', layer, box };
    // En capas pequeñas las esquinas no deben tapar la zona de arrastre.
    const inside = containsPoint(layer, box, point.x, point.y);
    const minSide = Math.min(box.w, box.h) * view.scale();
    const radius = inside ? Math.max(5, Math.min(HANDLE_HIT, minSide / 4)) : HANDLE_HIT;
    const corner = handles.corners.find((c) => near(c, radius));
    return corner ? { kind: 'scale', layer, box, corner } : null;
  }

  // Un gesto que cambia props: todo el arrastre es un solo paso de deshacer.
  function editGesture(layer, compute, done) {
    gestureCount += 1;
    const key = `canvas-${gestureCount}`;
    let last = '';
    let changed = false;
    return {
      move(point, event) {
        const props = compute(point, event);
        if (!props) return;
        const next = JSON.stringify(props);
        if (next === last) return;
        // La primera vez, un parche que no cambia nada no crea un paso de deshacer.
        if (!changed && Object.entries(props).every(([k, v]) => layer.props[k] === v)) return;
        last = next;
        if (api.patch(layer.id, props, key)) changed = true;
      },
      end() {
        active = null;
        snapGuides = [];
        api.redraw?.();
        if (changed) api.say(`${done}: ${layer.name}`);
      },
      cancel() {
        active = null;
        snapGuides = [];
        api.redraw?.();
        if (changed) api.undo();
        changed = false;
        api.say('Cambio cancelado');
      },
    };
  }

  function moveGesture(layer, start, view) {
    const box = boxOf(layer);
    const parts = api.getParts?.() ?? null;
    const others = api.getLayers()
      .filter((other) => other.visible && other.id !== layer.id)
      .map((other) => boxOf(other))
      .filter(Boolean);
    const lines = box ? snapLines({ size: api.getSize(), mirrorC: api.getMirrorAxis(), others }) : null;
    return editGesture(layer,
      (point, event) => {
        let dx = point.x - start.x;
        let dy = point.y - start.y;
        const previous = snapGuides;
        snapGuides = [];
        if (lines && !event?.altKey) {
          const live = parts ? withPieceLines(lines, parts, box.cx + dx, box.cy + dy) : lines;
          const snapped = snapMove(box, dx, dy, live, 6 / view.scale());
          dx = snapped.dx;
          dy = snapped.dy;
          snapGuides = snapped.guides;
        }
        const guidesChanged = snapGuides.length !== previous.length ||
          snapGuides.some((g, i) => g.axis !== previous[i].axis || g.at !== previous[i].at);
        if (guidesChanged) api.redraw?.();
        const dxFinal = snapGuides.some((g) => g.axis === 'x') ? dx : Math.round(dx);
        const dyFinal = snapGuides.some((g) => g.axis === 'y') ? dy : Math.round(dy);
        return movePatch(layer, dxFinal, dyFinal);
      },
      'Movida');
  }

  const lockedGesture = (layer) => ({
    move() {},
    end() {
      api.say(`«${layer.name}» está bloqueada. Desbloquéala para moverla.`);
    },
  });

  // Devuelve el gesto que empieza en ese punto, o null si la vista 2D debe desplazarse.
  function down(screen, view) {
    if (!api.isReady() || tool === 'pan') return null;
    const point = view.toDoc(screen.x, screen.y);
    const handle = handleAt(screen, point, view);
    if (handle?.kind === 'rotate') {
      active = 'rotate';
      return editGesture(handle.layer,
        (to, event) => rotatePatch(handle.layer, handle.box, point, to, event.shiftKey), 'Girada');
    }
    if (handle) {
      const { sx, sy, x, y } = handle.corner;
      // Se respeta dónde se cogió el asa, para que la caja no salte.
      const grabbed = view.toDoc(x, y);
      const dx = grabbed.x - point.x;
      const dy = grabbed.y - point.y;
      active = 'scale';
      return editGesture(handle.layer,
        (to, event) => scalePatch(handle.layer, handle.box, sx, sy, { x: to.x + dx, y: to.y + dy },
          isLocked() !== Boolean(event.shiftKey)),
        'Escalada');
    }

    const hit = hitTest(api.getLayers(), point.x, point.y, context());
    const selected = api.getSelected();

    if (hit) {
      if (hit.id !== selected?.id) api.select(hit.id);
      if (hit.locked) return lockedGesture(hit);
      active = 'move';
      return moveGesture(hit, point, view);
    }
    // Fuera de cualquier capa: arrastrar desplaza la vista y un clic quita la selección.
    return { pan: true, click: () => api.select(null) };
  }

  function cursorFor(screen, view) {
    if (!api.isReady() || tool === 'pan') return 'grab';
    const point = view.toDoc(screen.x, screen.y);
    const handle = handleAt(screen, point, view);
    if (handle?.kind === 'rotate') return 'grab';
    if (handle) {
      const centre = view.toScreen(handle.box.cx, handle.box.cy);
      const angle = Math.atan2(handle.corner.y - centre.y, handle.corner.x - centre.x);
      const step = Math.round(angle / (Math.PI / 4));
      return RESIZE_CURSORS[((step % 4) + 4) % 4];
    }
    const hit = hitTest(api.getLayers(), point.x, point.y, context());
    if (!hit) return 'default';
    return hit.locked ? 'not-allowed' : 'move';
  }

  // Flechas y Escape con la vista 2D enfocada. Devuelve true si la tecla se ha usado.
  function key(event) {
    if (!api.isReady() || event.ctrlKey || event.metaKey || event.altKey) return false;
    const layer = api.getSelected();
    if (!layer || tool === 'pan') return false;
    if (event.key === 'Escape') {
      api.select(null);
      api.say('Sin selección. Las flechas desplazan la vista.');
      return true;
    }
    if (!Object.hasOwn(ARROWS, event.key) || movePatch(layer, 0, 0) === null) return false;
    if (!layer.visible) return false;
    if (layer.locked) {
      api.say(`«${layer.name}» está bloqueada. Desbloquéala para moverla.`);
      return true;
    }
    const step = event.shiftKey ? 10 : 1;
    const [dx, dy] = ARROWS[event.key];
    // Mantener la tecla pulsada es un solo paso de deshacer.
    if (!event.repeat || !nudgeKey) {
      gestureCount += 1;
      nudgeKey = `nudge-${gestureCount}`;
    }
    if (api.patch(layer.id, movePatch(layer, dx * step, dy * step), nudgeKey)) {
      api.say(`Movida ${step} px: ${layer.name}`);
    }
    return true;
  }

  function readout(layer, box) {
    if (!layer || !active) return '';
    const p = layer.props;
    if (active === 'move') {
      return layer.type === 'ellipse'
        ? readoutText('move', { x: p.cx, y: p.cy })
        : readoutText('move', { x: p.x ?? 0, y: p.y ?? 0 });
    }
    if (active === 'scale') {
      if (layer.type === 'ellipse') return readoutText('scale', { w: p.rx, h: p.ry });
      if (layer.type === 'rect' || layer.type === 'image') {
        return readoutText('scale', { w: p.w ?? 0, h: p.h ?? 0 });
      }
      return readoutText('scale', { w: box.w, h: box.h });
    }
    return readoutText(active, box);
  }

  // Caja de selección, en píxeles CSS de la vista 2D.
  function drawOverlay(ctx, view) {
    const layer = api.getSelected();
    if (!layer || !layer.visible) return;
    const box = boxOf(layer);
    if (!box) return;
    const handles = handlesOf(box, view);
    const editable = !layer.locked && tool === 'select';
    const accent = token('--accent');
    const halo = token('--surface-canvas');

    const outline = () => {
      ctx.beginPath();
      handles.corners.forEach((c, i) => (i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y)));
      ctx.closePath();
      if (editable) {
        ctx.moveTo(handles.top.x, handles.top.y);
        ctx.lineTo(handles.rotate.x, handles.rotate.y);
      }
    };

    ctx.save();
    ctx.lineJoin = 'round';
    // Borde oscuro debajo: se distingue sobre cualquier color de pintura.
    ctx.setLineDash(layer.locked ? [6, 4] : []);
    ctx.strokeStyle = halo;
    ctx.lineWidth = 3.5;
    outline();
    ctx.stroke();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    if (editable) {
      ctx.setLineDash([]);
      ctx.fillStyle = accent;
      ctx.strokeStyle = halo;
      ctx.lineWidth = 1.5;
      for (const c of handles.corners) {
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate((box.rotation * Math.PI) / 180);
        ctx.fillRect(-HANDLE_SIZE / 2, -HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE);
        ctx.strokeRect(-HANDLE_SIZE / 2, -HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE);
        ctx.restore();
      }
      ctx.beginPath();
      ctx.arc(handles.rotate.x, handles.rotate.y, HANDLE_SIZE / 2 + 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    if (active) {
      const text = readout(layer, box);
      if (text) {
        ctx.setLineDash([]);
        ctx.font = `600 12px ${token('--font-ui')}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const width = ctx.measureText(text).width + READOUT_PAD * 2;
        const centre = view.toScreen(box.cx, box.cy);
        const lowest = Math.max(...handles.corners.map((c) => c.y));
        const highest = Math.min(...handles.corners.map((c) => c.y));
        let top = lowest + READOUT_GAP;
        if (top + READOUT_HEIGHT > ctx.canvas.clientHeight) top = highest - READOUT_GAP - READOUT_HEIGHT;
        const maxLeft = ctx.canvas.clientWidth - READOUT_MARGIN - width;
        const left = Math.max(READOUT_MARGIN, Math.min(centre.x - width / 2, maxLeft));
        ctx.fillStyle = token('--surface-raised');
        ctx.beginPath();
        ctx.roundRect(left, top, width, READOUT_HEIGHT, 4);
        ctx.fill();
        ctx.strokeStyle = token('--accent');
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = token('--text');
        ctx.fillText(text, left + width / 2, top + READOUT_HEIGHT / 2);
      }
    }
    ctx.restore();

    if (snapGuides.length) {
      const size = api.getSize?.() ?? 2048;
      ctx.save();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = token('--snap-guide');
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const guide of snapGuides) {
        const vertical = guide.axis === 'x';
        const from = vertical ? view.toScreen(guide.at, 0) : view.toScreen(0, guide.at);
        const to = vertical ? view.toScreen(guide.at, size) : view.toScreen(size, guide.at);
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  return {
    setTool(id) {
      tool = id;
    },
    getTool: () => tool,
    down,
    cursorFor,
    key,
    drawOverlay,
  };
}
