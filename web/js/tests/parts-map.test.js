// Pruebas de web/js/editor/parts-map.js: cálculo de partes.json a partir de las UV de las primitivas.

import { test, assert, assertEqual, assertDeepEqual } from './runner.js';
import { buildParts } from '../editor/parts-map.js';
import { parseParts } from '../editor/parts.js';

const SIZE = 2048;

function squareUV(x0, y0, x1, y1, size, withIndex) {
  if (withIndex) {
    return new Float32Array([
      x0 / size, y0 / size,
      x1 / size, y0 / size,
      x1 / size, y1 / size,
      x0 / size, y1 / size,
    ]);
  }
  return new Float32Array([
    x0 / size, y0 / size,
    x1 / size, y0 / size,
    x1 / size, y1 / size,
    x0 / size, y0 / size,
    x1 / size, y1 / size,
    x0 / size, y1 / size,
  ]);
}

function squarePrimitive(shape, x0, y0, x1, y1, { size = SIZE, withIndex = true } = {}) {
  return {
    shape,
    uv: squareUV(x0, y0, x1, y1, size, withIndex),
    index: withIndex ? new Uint32Array([0, 1, 2, 0, 2, 3]) : null,
  };
}

test('parts-map: dos cuadrados UV separados dan dos piezas', () => {
  const result = buildParts([
    squarePrimitive('hood', 100, 100, 600, 600),
    squarePrimitive('nose', 1200, 1200, 1600, 1600),
  ]);
  const parsed = parseParts(result);
  assert(parsed !== null, 'el resultado debe pasar parseParts');
  assertEqual(result.version, 1);
  assertEqual(result.size, SIZE);
  assertEqual(result.cell, 16);
  assertEqual(result.cols, 128);
  assertEqual(result.rows, 128);
  assertEqual(result.pieces.length, 2);
  assertEqual(result.pieces[0].id, 1);
  assertEqual(result.pieces[0].shape, 'hood');
  assertEqual(result.pieces[0].area, 250000);
  assertDeepEqual(result.pieces[0].bbox, [100, 100, 600, 600]);
  assertEqual(result.pieces[1].id, 2);
  assertEqual(result.pieces[1].shape, 'nose');
  assertEqual(result.pieces[1].area, 160000);
  assertDeepEqual(result.pieces[1].bbox, [1200, 1200, 1600, 1600]);
  assertEqual(parsed.grid[10 * 128 + 10], 1, 'celda dentro del primer cuadrado');
  assertEqual(parsed.grid[75 * 128 + 75], 2, 'celda dentro del segundo cuadrado');
  assertEqual(parsed.grid[0], 0, 'celda fuera de las piezas');
});

test('parts-map: isla diminuta y tira estrecha se filtran', () => {
  const result = buildParts([
    squarePrimitive('big', 100, 100, 600, 600),
    squarePrimitive('tiny', 900, 100, 910, 110),
    squarePrimitive('strip', 900, 400, 1400, 410),
  ]);
  assert(parseParts(result) !== null, 'el resultado debe pasar parseParts');
  assertEqual(result.pieces.length, 1);
  assertEqual(result.pieces[0].shape, 'big');
  assertEqual(result.pieces[0].area, 250000);
});

test('parts-map: isla duplicada se quita', () => {
  const result = buildParts([
    squarePrimitive('hood', 100, 100, 600, 600),
    squarePrimitive('hood', 100, 100, 600, 600),
  ]);
  assert(parseParts(result) !== null, 'el resultado debe pasar parseParts');
  assertEqual(result.pieces.length, 1);
  assertEqual(result.pieces[0].area, 250000);
  assertDeepEqual(result.pieces[0].bbox, [100, 100, 600, 600]);
});

test('parts-map: index null usa triángulos seguidos', () => {
  const result = buildParts([
    squarePrimitive('hood', 100, 100, 600, 600, { withIndex: false }),
  ]);
  assert(parseParts(result) !== null, 'el resultado debe pasar parseParts');
  assertEqual(result.pieces.length, 1);
  assertEqual(result.pieces[0].area, 250000);
  assertDeepEqual(result.pieces[0].bbox, [100, 100, 600, 600]);
});

test('parts-map: primitiva con índice fuera de rango se salta', () => {
  const bad = squarePrimitive('bad', 800, 100, 1200, 500);
  bad.index = new Uint32Array([0, 1, 9, 0, 2, 3]);
  const result = buildParts([
    bad,
    squarePrimitive('good', 100, 100, 600, 600),
  ]);
  assert(parseParts(result) !== null, 'el resultado debe pasar parseParts');
  assertEqual(result.pieces.length, 1);
  assertEqual(result.pieces[0].shape, 'good');
});

test('parts-map: modelo demasiado grande lanza error', () => {
  const message = 'Modelo demasiado grande para calcular las piezas.';
  for (const primitive of [
    { shape: 'x', uv: { length: 4000002 }, index: null },
    { shape: 'x', uv: new Float32Array(2), index: { length: 3000003 } },
  ]) {
    let caught = null;
    try {
      buildParts([primitive]);
    } catch (error) {
      caught = error;
    }
    assert(caught instanceof Error, 'debe lanzar un error');
    assertEqual(caught.message, message);
  }
});

test('parts-map: presupuesto de celdas corta 200 000 triángulos a hoja completa en menos de 2 s', () => {
  const index = new Uint32Array(600000);
  for (let i = 0; i < index.length; i += 3) {
    index[i] = 0;
    index[i + 1] = 1;
    index[i + 2] = 2;
  }
  const primitive = {
    shape: 'hood',
    uv: new Float32Array([0, 0, 1, 0, 0, 1]),
    index,
  };
  const start = performance.now();
  let caught = null;
  try {
    buildParts([primitive]);
  } catch (error) {
    caught = error;
  }
  const elapsed = performance.now() - start;
  assert(caught instanceof Error, 'debe lanzar un error');
  assertEqual(caught.message, 'El modelo es demasiado complejo para calcular las piezas.');
  assert(elapsed < 2000, `debe terminar en menos de 2 s (tardó ${elapsed.toFixed(0)} ms)`);
});

test('parts-map: buildParts coincide con tools/parts_map.py (Mazda)', async () => {
  let uvResponse;
  try {
    uvResponse = await fetch('/models/mx52016/uv.json');
  } catch (_error) {
    return;
  }
  if (uvResponse.status === 404) return;
  assert(uvResponse.ok, `No se pudo leer uv.json (${uvResponse.status})`);
  const rawPrimitives = await uvResponse.json();
  const primitives = rawPrimitives.map((primitive) => ({
    shape: primitive.shape,
    uv: Float32Array.from(primitive.uv),
    index: primitive.index === null ? null : Uint32Array.from(primitive.index),
  }));

  let refResponse;
  try {
    refResponse = await fetch('/models/mx52016/parts-ref.json');
  } catch (_error) {
    return;
  }
  assert(refResponse.ok, `No se pudo leer parts-ref.json (${refResponse.status})`);
  const reference = await refResponse.json();
  const result = buildParts(primitives, reference.size);
  const parsed = parseParts(result);
  assert(parsed !== null, 'el resultado debe pasar parseParts');
  assertEqual(result.pieces.length, reference.pieces.length, 'número de piezas');
  for (let i = 0; i < reference.pieces.length; i++) {
    const got = result.pieces[i];
    const want = reference.pieces[i];
    assertEqual(got.id, want.id, `id de la pieza ${i + 1}`);
    assertEqual(got.shape, want.shape, `shape de la pieza ${i + 1}`);
    assertEqual(got.area, want.area, `area de la pieza ${i + 1}`);
    for (let j = 0; j < 4; j++) {
      assert(
        Math.abs(got.bbox[j] - want.bbox[j]) <= 1e-6,
        `bbox[${j}] de la pieza ${i + 1}: ${got.bbox[j]} frente a ${want.bbox[j]}`,
      );
    }
  }
  const wantGrid = atob(reference.grid);
  assertEqual(wantGrid.length, parsed.grid.length, 'tamaño de rejilla');
  let equal = 0;
  for (let i = 0; i < parsed.grid.length; i++) {
    if (parsed.grid[i] === wantGrid.charCodeAt(i)) equal++;
  }
  const ratio = equal / parsed.grid.length;
  assert(ratio >= 0.99, `rejilla igual solo en ${(ratio * 100).toFixed(2)} % de las celdas`);
});
