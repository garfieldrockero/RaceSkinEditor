// Development check page of the 3D viewer (not part of the editor). Query: ?car=<key>&view=<name>,
// &spec=1 uses the template spec_base.png, &repaint=1 changes the paint after the first render.
// Automation reads window.__viewer (tools/ffcheck.py).
import { createViewer } from '../js/viewer/viewer.js';

const SIZE = 2048;
const params = new URLSearchParams(location.search);
const carKey = params.get('car') || 'toyotagr86';
const view = params.get('view') || '3q';
const info = document.getElementById('info');
const canvas = document.getElementById('view');
const report = { done: false, ok: false, error: null };
window.__viewer = report;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function newCanvas() {
  const c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  return c;
}

/** Sample livery: gradient, diagonal stripes and repeated text, so orientation is easy to read. */
function drawPaint(target) {
  const g = target.getContext('2d');
  const gradient = g.createLinearGradient(0, 0, SIZE, SIZE);
  gradient.addColorStop(0, '#d7263d');
  gradient.addColorStop(0.5, '#f4a300');
  gradient.addColorStop(1, '#1b6ec2');
  g.fillStyle = gradient;
  g.fillRect(0, 0, SIZE, SIZE);
  g.save();
  g.translate(SIZE / 2, SIZE / 2);
  g.rotate(Math.PI / 4);
  g.fillStyle = '#ffffff';
  for (let x = -SIZE; x < SIZE; x += 360) g.fillRect(x, -SIZE, 70, SIZE * 2);
  g.restore();
  g.font = 'bold 96px sans-serif';
  g.fillStyle = '#101215';
  for (let y = 120, row = 0; y < SIZE; y += 200, row += 1) {
    for (let x = (row % 2) * 260 - 100; x < SIZE; x += 520) g.fillText('SKIN 3D', x, y);
  }
}

async function loadImage(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}

async function run() {
  if (!/^[a-z0-9_]+$/.test(carKey)) throw new Error('coche no válido');
  const response = await fetch('../models/index.json');
  const index = await response.json();
  const entry = index.cars.find((c) => c.key === carKey);
  if (!entry) throw new Error('coche desconocido');

  const viewer = createViewer(document.getElementById('stage'));
  const paint = newCanvas();
  drawPaint(paint);
  viewer.setPaintSource(paint);

  if (params.get('spec') === '1') {
    const spec = newCanvas();
    const g = spec.getContext('2d');
    const image = await loadImage(`../templates/${carKey}/spec_base.png`);
    g.drawImage(image, 0, 0);
    report.specSample = Array.from(g.getImageData(SIZE / 2, SIZE / 2, 1, 1).data);
    viewer.setSpecSource(spec);
  }

  // &flat=rrggbb: uniform spec map, to check the channels (red = metal, green = roughness, blue = clearcoat).
  const flat = params.get('flat');
  if (flat && /^[0-9a-f]{6}$/i.test(flat)) {
    const spec = newCanvas();
    const g = spec.getContext('2d');
    g.fillStyle = `#${flat}`;
    g.fillRect(0, 0, SIZE, SIZE);
    viewer.setSpecSource(spec);
  }

  report.load = await viewer.loadCar(entry);

  // Simulated click on the hood, seen from above.
  let picked = null;
  canvas.addEventListener('click', (event) => {
    picked = viewer.pickUV(event.clientX, event.clientY);
  });
  const click = (at) => {
    picked = null;
    canvas.dispatchEvent(new MouseEvent('click', { clientX: at.clientX, clientY: at.clientY, bubbles: true }));
    return picked;
  };
  viewer.setView('top');
  await wait(700);
  const hood = viewer.debug.partCenter('hood');
  report.hoodClick = hood ? { at: hood, hit: click(hood) } : null;
  report.cornerClick = click({ clientX: 2, clientY: 2 });

  viewer.setView(view);
  await wait(700);

  if (params.get('repaint') === '1') {
    const g = paint.getContext('2d');
    g.fillStyle = '#19e36b';
    g.fillRect(0, 0, SIZE, SIZE / 2);
    viewer.markDirty('paint');
    await wait(300);
  }

  // &next=<key>: switches car (twice at once, the last call must win).
  const next = index.cars.find((c) => c.key === params.get('next'));
  if (next) {
    await Promise.all([viewer.loadCar(entry), viewer.loadCar(next)]);
    await wait(300);
    report.switched = {
      pickable: ['hood', 'nose'].some((name) => viewer.debug.partCenter(name) !== null),
      load: await viewer.loadCar(next),
    };
  }

  // Nothing is moving: no more frames must be drawn (render on demand).
  const before = viewer.debug.frames;
  await wait(500);
  report.idleFrames = viewer.debug.frames - before;
  report.frames = viewer.debug.frames;

  // &dispose=1: releases everything; later calls must be harmless.
  if (params.get('dispose') === '1') {
    viewer.dispose();
    viewer.dispose();
    viewer.markDirty('paint');
    viewer.resize();
    report.disposed = viewer.pickUV(700, 400) === null;
  }
}

run().then(
  () => {
    report.ok = true;
    report.done = true;
    info.textContent = `${carKey} / ${view}`;
  },
  (error) => {
    report.error = String(error?.message || error);
    report.done = true;
    info.textContent = `Error: ${report.error}`;
  },
);
