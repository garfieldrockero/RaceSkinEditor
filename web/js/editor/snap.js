// Ajuste de alineación al mover: caja alineada con los ejes, líneas de referencia y enganche.

const DEG = Math.PI / 180;

// Caja alineada con los ejes de una caja girada de layerBox ({cx, cy, w, h, rotation}).
export function boundsOf(box) {
  const r = (Number.isFinite(box.rotation) ? box.rotation : 0) * DEG;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const halfW = (Math.abs((box.w ?? 0) * cos) + Math.abs((box.h ?? 0) * sin)) / 2;
  const halfH = (Math.abs((box.w ?? 0) * sin) + Math.abs((box.h ?? 0) * cos)) / 2;
  return {
    left: box.cx - halfW,
    right: box.cx + halfW,
    top: box.cy - halfH,
    bottom: box.cy + halfH,
    cx: box.cx,
    cy: box.cy,
  };
}

// Líneas a las que engancharse. `others` son cajas de layerBox de las demás capas visibles.
export function snapLines({ size, mirrorC = null, others = [] }) {
  const xs = [size / 2];
  const ys = [size / 2];
  if (mirrorC !== null && mirrorC !== undefined && Number.isFinite(mirrorC)) ys.push(mirrorC);
  for (const box of others ?? []) {
    if (!box) continue;
    const b = boundsOf(box);
    xs.push(b.left, b.cx, b.right);
    ys.push(b.top, b.cy, b.bottom);
  }
  return { xs, ys };
}

// Ajuste de un desplazamiento: prueba left, cx y right contra xs (top, cy y bottom contra ys) y
// toma el ajuste más pequeño de cada eje si no supera `threshold`.
export function snapMove(box, dx, dy, lines, threshold) {
  const b = boundsOf(box);
  const limit = Number.isFinite(threshold) && threshold >= 0 ? threshold : 0;
  const closest = (positions, targets, delta) => {
    let best = null;
    for (const target of targets ?? []) {
      if (!Number.isFinite(target)) continue;
      for (const position of positions) {
        const shift = target - (position + delta);
        if (Math.abs(shift) <= limit && (best === null || Math.abs(shift) < Math.abs(best.shift))) {
          best = { shift, at: target };
        }
      }
    }
    return best;
  };
  const sx = closest([b.left, b.cx, b.right], lines?.xs, dx);
  const sy = closest([b.top, b.cy, b.bottom], lines?.ys, dy);
  const guides = [];
  if (sx) guides.push({ axis: 'x', at: sx.at });
  if (sy) guides.push({ axis: 'y', at: sy.at });
  return {
    dx: sx ? dx + sx.shift : dx,
    dy: sy ? dy + sy.shift : dy,
    guides,
  };
}
