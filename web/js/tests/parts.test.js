// Pruebas de web/js/editor/parts.js: validación de parts.json, consulta por rejilla y líneas.

import { test, assert, assertEqual, assertDeepEqual } from './runner.js';
import { parseParts, pieceAt, pieceCenter, withPieceLines } from '../editor/parts.js';

const SIZE = 64;
const CELL = 16;
const COLS = 4;
const ROWS = 4;

function encodeGrid(values) {
  let binary = '';
  for (const value of values) binary += String.fromCharCode(value);
  return btoa(binary);
}

function validGrid() {
  return [
    1, 2, 0, 0,
    0, 1, 0, 0,
    0, 0, 2, 0,
    0, 0, 0, 0,
  ];
}

function validData(overrides = {}) {
  return {
    version: 1,
    size: SIZE,
    cell: CELL,
    cols: COLS,
    rows: ROWS,
    pieces: [
      { id: 1, shape: 'hood', area: 300, bbox: [0, 0, 32, 32] },
      { id: 2, shape: 'nose', area: 120, bbox: [32, 32, 64, 64] },
    ],
    grid: encodeGrid(validGrid()),
    ...overrides,
  };
}

function withPiece(patch, index = 0) {
  const data = validData();
  data.pieces = data.pieces.map((piece, i) => (i === index ? { ...piece, ...patch } : piece));
  return data;
}

test('parts: parseParts acepta un parts.json válido', () => {
  const parsed = parseParts(validData());
  assert(parsed !== null, 'debe aceptar un fichero válido');
  assertEqual(parsed.size, SIZE);
  assertEqual(parsed.cell, CELL);
  assertEqual(parsed.cols, COLS);
  assertEqual(parsed.rows, ROWS);
  assertDeepEqual(parsed.pieces, [
    { id: 1, shape: 'hood', area: 300, bbox: [0, 0, 32, 32] },
    { id: 2, shape: 'nose', area: 120, bbox: [32, 32, 64, 64] },
  ]);
  assert(parsed.grid instanceof Uint8Array, 'la rejilla es un Uint8Array');
  assertEqual(parsed.grid.length, COLS * ROWS);
  assertDeepEqual(Array.from(parsed.grid), validGrid());
});

test('parts: parseParts acepta size que no es múltiplo de cell', () => {
  const cells = 5 * 5;
  const data = {
    version: 1,
    size: 70,
    cell: 16,
    cols: 5,
    rows: 5,
    pieces: [],
    grid: encodeGrid(new Array(cells).fill(0)),
  };
  const parsed = parseParts(data);
  assert(parsed !== null, 'cols y rows son Math.ceil(size / cell)');
  assertEqual(parsed.cols, 5);
  assertEqual(parsed.grid.length, cells);
});

test('parts: parseParts rechaza cabecera y rangos inválidos', () => {
  const cases = [
    ['null', null],
    ['no objeto', 42],
    ['array', []],
    ['version distinta', validData({ version: 2 })],
    ['version cadena', validData({ version: '1' })],
    ['size pequeño', validData({ size: 63 })],
    ['size grande', validData({ size: 8193 })],
    ['size no entero', validData({ size: 64.5 })],
    ['cell pequeño', validData({ cell: 3 })],
    ['cell grande', validData({ cell: 65 })],
    ['cell no entero', validData({ cell: 4.5 })],
    ['cols incoherente', validData({ cols: 3 })],
    ['rows incoherente', validData({ rows: 3 })],
    ['demasiadas celdas', validData({
      size: 1028, cell: 4, cols: 257, rows: 257, pieces: [], grid: '',
    })],
  ];
  for (const [label, data] of cases) {
    assertEqual(parseParts(data), null, label);
  }
});

test('parts: parseParts rechaza piezas inválidas', () => {
  const tooMany = Array.from({ length: 256 }, (_, i) => ({
    id: i + 1, shape: 'x', area: 1, bbox: [0, 0, 1, 1],
  }));
  const cases = [
    ['pieces no array', validData({ pieces: {} })],
    ['más de 255 piezas', validData({ pieces: tooMany })],
    ['pieza null', validData({ pieces: [null] })],
    ['id desordenado', withPiece({ id: 2 }, 0)],
    ['id ausente', withPiece({ id: undefined }, 0)],
    ['shape no cadena', withPiece({ shape: 12 })],
    ['shape demasiado larga', withPiece({ shape: 'a'.repeat(65) })],
    ['area no finita', withPiece({ area: Infinity })],
    ['bbox corta', withPiece({ bbox: [0, 0, 32] })],
    ['bbox no array', withPiece({ bbox: '0,0,32,32' })],
    ['bbox con cadena', withPiece({ bbox: ['0', 0, 32, 32] })],
    ['bbox con infinito', withPiece({ bbox: [0, 0, Infinity, 32] })],
    ['x0 no menor que x1', withPiece({ bbox: [32, 0, 32, 32] })],
    ['y0 no menor que y1', withPiece({ bbox: [0, 32, 32, 32] })],
  ];
  for (const [label, data] of cases) {
    assertEqual(parseParts(data), null, label);
  }
});

test('parts: parseParts rechaza rejillas inválidas', () => {
  const badIdGrid = (() => {
    const data = validData();
    const values = validGrid();
    values[2] = 3;
    data.grid = encodeGrid(values);
    return data;
  })();
  const cases = [
    ['grid no cadena', validData({ grid: null })],
    ['grid demasiado larga', validData({ grid: validData().grid + 'AAAA' })],
    ['grid base64 inválida', validData({ grid: '!!!' })],
    ['grid decodificada corta', validData({ grid: encodeGrid(new Array(COLS * ROWS - 1).fill(0)) })],
    ['grid decodificada larga', validData({ grid: encodeGrid(new Array(COLS * ROWS + 1).fill(0)) })],
    ['id mayor que piezas', badIdGrid],
  ];
  for (const [label, data] of cases) {
    assertEqual(parseParts(data), null, label);
  }
});

test('parts: pieceAt consulta la rejilla y los bordes de celda', () => {
  const parsed = parseParts(validData());
  assert(parsed !== null);
  const first = parsed.pieces[0];
  const second = parsed.pieces[1];

  assertEqual(pieceAt(parsed, 8, 8), first, 'interior de la celda (0,0)');
  assertEqual(pieceAt(parsed, 40, 40), second, 'interior de la celda (2,2)');

  assertEqual(pieceAt(parsed, 15.9, 8), first, 'último píxel de la celda 0');
  assertEqual(pieceAt(parsed, 16, 8), second, 'el borde de celda pasa a la siguiente');
  assertEqual(pieceAt(parsed, 16, 16), first, 'borde vertical de celda');
  assertEqual(pieceAt(parsed, 32, 8), null, 'la celda siguiente está vacía');
});

test('parts: pieceAt devuelve null fuera de la hoja o en celda 0', () => {
  const parsed = parseParts(validData());
  assert(parsed !== null);

  assertEqual(pieceAt(parsed, -1, 8), null, 'x negativa');
  assertEqual(pieceAt(parsed, 8, -1), null, 'y negativa');
  assertEqual(pieceAt(parsed, SIZE, 8), null, 'x igual a size');
  assertEqual(pieceAt(parsed, 8, SIZE), null, 'y igual a size');
  assertEqual(pieceAt(parsed, 40, 8), null, 'celda (2,0) vale 0');
  assertEqual(pieceAt(parsed, 8, 40), null, 'celda (0,2) vale 0');
  assertEqual(pieceAt(null, 8, 8), null, 'sin parts');
  assertEqual(pieceAt(parsed, NaN, 8), null, 'coordenada no finita');
});

test('parts: pieceCenter calcula el centro de la caja', () => {
  const piece = { id: 1, shape: 'hood', area: 1, bbox: [10, 20, 30, 50] };
  assertDeepEqual(pieceCenter(piece), { x: 20, y: 35 });
  assertDeepEqual(pieceCenter({ bbox: [0, 0, 32, 32] }), { x: 16, y: 16 });
});

test('parts: withPieceLines añade el centro sin modificar las líneas', () => {
  const parsed = parseParts(validData());
  assert(parsed !== null);
  const lines = { xs: [1, 2], ys: [3] };
  const result = withPieceLines(lines, parsed, 8, 8);
  assert(result !== lines, 'devuelve un objeto nuevo');
  assert(result.xs !== lines.xs && result.ys !== lines.ys, 'las listas son copias');
  assertEqual(result.xs.length, lines.xs.length + 1, 'añade un valor a xs');
  assertEqual(result.ys.length, lines.ys.length + 1, 'añade un valor a ys');
  assertDeepEqual(result, { xs: [1, 2, 16], ys: [3, 16] });
  assertDeepEqual(lines, { xs: [1, 2], ys: [3] }, 'las líneas originales no cambian');
});

test('parts: withPieceLines sin pieza devuelve las mismas líneas', () => {
  const parsed = parseParts(validData());
  assert(parsed !== null);
  const lines = { xs: [1, 2], ys: [3] };
  assertEqual(withPieceLines(lines, parsed, 40, 8), lines, 'celda 0');
  assertEqual(withPieceLines(lines, parsed, -1, 8), lines, 'fuera de la hoja');
  assertEqual(withPieceLines(lines, parsed, SIZE, 8), lines, 'borde de la hoja');
  assertDeepEqual(lines, { xs: [1, 2], ys: [3] });
});
