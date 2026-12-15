// Datos de ejemplo de la maqueta y dibujo de las vistas falsas. Sin lógica de negocio.
import { token } from './dom.js';

export const MOCK_CARS = [
  { key: 'formulavee', name: 'Formula Vee', paintFolder: '', paintSize: 2048 },
  { key: 'toyotagr86', name: 'Toyota GR86', paintFolder: '', paintSize: 2048 },
  { key: 'porsche9922cup', name: 'Porsche 992.2 Cup', paintFolder: '', paintSize: 2048 },
  { key: 'bmwm2g87', name: 'BMW M2 G87', paintFolder: '', paintSize: 2048 },
  { key: 'mx52016', name: 'Mazda MX-5 2016', paintFolder: 'mx5 mx52016', paintSize: 2048 },
];

export const MOCK_TOOLS = [
  { id: 'select', label: 'Seleccionar y transformar', key: 'V', icon: 'select' },
  { id: 'pan', label: 'Mover la vista', key: 'H', icon: 'move' },
  { id: 'brush', label: 'Pincel', key: 'B', icon: 'brush' },
  { id: 'eraser', label: 'Goma', key: 'E', icon: 'eraser' },
  { id: 'eyedropper', label: 'Cuentagotas', key: 'I', icon: 'eyedropper' },
  { id: 'rect', label: 'Rectángulo', key: 'R', icon: 'rect' },
  { id: 'ellipse', label: 'Elipse', key: 'O', icon: 'ellipse' },
  { id: 'text', label: 'Texto', key: 'T', icon: 'text' },
  { id: 'gradient', label: 'Degradado', key: 'G', icon: 'gradient' },
];

export const MOCK_GUIDES = [
  { id: 'wire', label: 'Wire', icon: 'wire', dot: '--guide-wire', pressed: true },
  { id: 'mask', label: 'Máscara', icon: 'mask', dot: '--guide-mask', pressed: false },
  { id: 'numbers', label: 'Números', icon: 'hash', dot: '--guide-numbers', pressed: true },
  { id: 'sponsors', label: 'Patrocinadores', icon: 'sponsor', dot: '--guide-sponsors', pressed: false },
  { id: 'mandatory', label: 'Obligatorio', icon: 'flag', dot: '--guide-mandatory', pressed: false },
];

// Orden: de arriba (primera) a abajo (última).
export const MOCK_LAYERS = [
  { id: 'l5', name: 'Número 7', type: 'text', typeLabel: 'Texto', visible: true, locked: false, opacity: 100, blend: 'source-over', colorToken: '--demo-paint-3' },
  { id: 'l4', name: 'Franja central', type: 'shape', typeLabel: 'Forma', visible: true, locked: false, opacity: 100, blend: 'source-over', colorToken: '--demo-paint-2' },
  { id: 'l3', name: 'Logo patrocinador.png', type: 'image', typeLabel: 'Imagen', visible: true, locked: false, opacity: 90, blend: 'source-over', colorToken: '' },
  { id: 'l2', name: 'Degradado lateral', type: 'gradient', typeLabel: 'Degradado', visible: false, locked: false, opacity: 60, blend: 'multiply', colorToken: '--demo-paint-3' },
  { id: 'l1', name: 'Base', type: 'fill', typeLabel: 'Color', visible: true, locked: true, opacity: 100, blend: 'source-over', colorToken: '--demo-paint-1' },
];

export const MOCK_SPEC_LAYERS = [
  { id: 's2', name: 'Metal en el capó', type: 'shape', typeLabel: 'Forma', visible: true, locked: false, opacity: 100, blend: 'source-over', colorToken: '--demo-paint-2' },
  { id: 's1', name: 'Barniz brillante', type: 'fill', typeLabel: 'Color', visible: true, locked: true, opacity: 100, blend: 'source-over', colorToken: '--demo-paint-3' },
];

export const LAYER_TYPE_ICONS = new Map([
  ['text', 'text'], ['shape', 'rect'], ['image', 'image'], ['gradient', 'gradient'], ['fill', 'fill'],
]);

export const BLEND_OPTIONS = [
  ['source-over', 'Normal'], ['multiply', 'Multiplicar'], ['screen', 'Trama'], ['overlay', 'Superponer'],
  ['darken', 'Oscurecer'], ['lighten', 'Aclarar'], ['difference', 'Diferencia'],
];

// Ajusta el canvas a su tamaño CSS (con devicePixelRatio), lo redibuja al cambiar de tamaño
// y devuelve la función `redraw` para forzar un repintado.
export function fitCanvas(canvas, draw) {
  const render = () => {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(canvas.clientWidth * dpr);
    const hgt = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== hgt) canvas.height = hgt;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, hgt);
    draw(ctx, w, hgt, dpr);
  };
  new ResizeObserver(render).observe(canvas);
  render();
  return render;
}

// Coche de perfil, dibujado en una caja de 100 x 36 unidades.
export function drawMockCar(ctx, w, h) {
  const paint1 = token('--demo-paint-1');
  const paint2 = token('--demo-paint-2');
  const paint3 = token('--demo-paint-3');
  const s = Math.min((w * 0.78) / 100, (h * 0.6) / 36);
  ctx.save();
  ctx.translate((w - 100 * s) / 2, (h - 36 * s) / 2);
  ctx.scale(s, s);

  ctx.fillStyle = token('--scrim');
  ctx.beginPath();
  ctx.ellipse(50, 33, 46, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();

  const body = new Path2D('M4 26 L4 20 Q4 17 8 16.5 L22 14 Q30 5 40 4 L62 4 Q72 5 80 13 L92 16 Q97 17 97 21 L97 26 Z');
  ctx.fillStyle = paint1;
  ctx.fill(body);
  ctx.save();
  ctx.clip(body);
  ctx.fillStyle = paint2;
  ctx.fillRect(0, 22, 100, 2.2);
  ctx.fillStyle = paint3;
  ctx.fillRect(0, 24.4, 100, 0.8);
  ctx.restore();

  ctx.fillStyle = token('--demo-glass');
  ctx.beginPath();
  ctx.moveTo(26, 13);
  ctx.lineTo(32, 6.5);
  ctx.lineTo(40, 5.5);
  ctx.lineTo(62, 5.5);
  ctx.lineTo(70, 6.5);
  ctx.lineTo(77, 13);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = paint2;
  ctx.beginPath();
  ctx.arc(50, 17.5, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = paint3;
  ctx.font = `700 4px ${token('--font-ui')}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('7', 50, 17.8);

  for (const cx of [22, 79]) {
    ctx.fillStyle = token('--demo-tire');
    ctx.beginPath();
    ctx.arc(cx, 26.5, 6.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = token('--border-strong');
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(cx, 26.5, 3, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

// Islas de la plantilla, en coordenadas 0..1 [x, y, ancho, alto].
const ISLANDS = [
  [0.05, 0.05, 0.42, 0.28], [0.53, 0.05, 0.42, 0.28],
  [0.05, 0.38, 0.27, 0.25], [0.35, 0.38, 0.27, 0.25], [0.65, 0.38, 0.3, 0.25],
  [0.05, 0.68, 0.4, 0.27], [0.5, 0.68, 0.45, 0.27],
];
const NUMBER_BOXES = [[0.09, 0.42, 0.18, 0.17]];
const SPONSOR_BOXES = [[0.69, 0.42, 0.22, 0.08], [0.69, 0.52, 0.22, 0.08]];
const MANDATORY_BOXES = [[0.05, 0.68, 0.12, 0.1]];

function boxPath(ctx, side, boxes) {
  ctx.beginPath();
  for (const [x, y, bw, bh] of boxes) ctx.roundRect(x * side, y * side, bw * side, bh * side, 3);
}

// guides: { wire, mask, numbers, sponsors, mandatory } (booleanos)
export function drawMockTemplate(ctx, w, h, dpr, guides) {
  const side = Math.floor(Math.min(w, h) * 0.9);
  const x0 = Math.round((w - side) / 2);
  const y0 = Math.round((h - side) / 2);
  ctx.save();
  ctx.translate(x0, y0);
  ctx.fillStyle = token('--demo-paint-1');
  ctx.fillRect(0, 0, side, side);
  ctx.fillStyle = token('--demo-paint-2');
  ctx.fillRect(side * 0.46, 0, side * 0.08, side);
  ctx.fillStyle = token('--demo-paint-3');
  ctx.fillRect(side * 0.44, 0, side * 0.01, side);
  ctx.fillRect(side * 0.55, 0, side * 0.01, side);

  ctx.lineWidth = Math.max(1, dpr);
  if (guides.mask) {
    boxPath(ctx, side, ISLANDS);
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = token('--guide-mask');
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  if (guides.wire) {
    boxPath(ctx, side, ISLANDS);
    ctx.strokeStyle = token('--guide-wire');
    ctx.stroke();
  }
  ctx.setLineDash([6 * dpr, 4 * dpr]);
  const dashed = [
    [guides.numbers, NUMBER_BOXES, '--guide-numbers'],
    [guides.sponsors, SPONSOR_BOXES, '--guide-sponsors'],
    [guides.mandatory, MANDATORY_BOXES, '--guide-mandatory'],
  ];
  for (const [on, boxes, name] of dashed) {
    if (!on) continue;
    boxPath(ctx, side, boxes);
    ctx.strokeStyle = token(name);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.restore();

  ctx.strokeStyle = token('--border-strong');
  ctx.lineWidth = 1;
  ctx.strokeRect(x0 + 0.5, y0 + 0.5, side - 1, side - 1);
}
