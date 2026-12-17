// Mapa de piezas pintables (parts.json) a partir de las UV de las primitivas del modelo.
// Port puro de tools/parts_map.py, sin DOM ni Three.js.

const MAX_VERTICES = 2000000;
const MAX_TRIANGLES = 1000000;
const MAX_PIECES = 255;
const MAX_RASTER_CELLS = 20000000;
const TOO_COMPLEX = 'El modelo es demasiado complejo para calcular las piezas.';
const MIN_AREA = 1500.0;
const MIN_SIDE = 12.0;
const DUPLICATE_TOLERANCE = 2.0;
const CELL = 16;
const BASE64_CHUNK = 0x2000;

// Redondeo a entero como round() de Python: los .5 van al par más cercano.
function roundHalfEven(value) {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

// Redondeo a un decimal como round(x, 1) de Python: sobre el valor binario exacto y, en los
// empates exactos (.25 y .75), al decimal par.
function roundTo1(value) {
  if (!Number.isFinite(value)) return value;
  const frac = Math.abs(value) % 1;
  if (frac === 0.25 || frac === 0.75) {
    const abs = Math.abs(value);
    const floorTenths = Math.floor(abs * 10);
    const tenths = frac === 0.25 ? floorTenths : floorTenths + 1;
    const rounded = tenths / 10;
    return value < 0 ? -rounded : rounded;
  }
  return Number(value.toFixed(1));
}

function primitiveShape(value) {
  if (typeof value !== 'string') return '';
  const cut = value.indexOf('_');
  return cut === -1 ? value : value.slice(0, cut);
}

function isArrayLike(value) {
  return value !== null && typeof value === 'object' &&
    Number.isInteger(value.length) && value.length >= 0;
}

// Valida todas las primitivas, comprueba los topes totales y deja solo las que se procesarán.
function collectJobs(primitives) {
  const jobs = [];
  let totalVertices = 0;
  let totalTriangles = 0;
  for (const primitive of primitives) {
    if (primitive === null || typeof primitive !== 'object') continue;
    const uv = primitive.uv;
    if (!isArrayLike(uv) || uv.length % 2 !== 0) continue;
    const vertexCount = uv.length / 2;
    const hasIndex = primitive.index !== null && primitive.index !== undefined;
    let index = null;
    let triangleCount;
    if (hasIndex) {
      index = primitive.index;
      if (!isArrayLike(index) || index.length % 3 !== 0) continue;
      triangleCount = index.length / 3;
    } else {
      triangleCount = Math.floor(vertexCount / 3);
    }
    totalVertices += vertexCount;
    totalTriangles += triangleCount;
    if (totalVertices > MAX_VERTICES || totalTriangles > MAX_TRIANGLES) {
      throw new Error('Modelo demasiado grande para calcular las piezas.');
    }
    if (hasIndex) {
      let valid = true;
      for (let i = 0; i < index.length; i++) {
        const value = index[i];
        if (!Number.isInteger(value) || value < 0 || value >= vertexCount) {
          valid = false;
          break;
        }
      }
      if (!valid) continue;
    }
    jobs.push({
      shape: primitiveShape(primitive.shape),
      uv,
      index,
      hasIndex,
      vertexCount,
      triangleCount,
    });
  }
  return jobs;
}

function primitiveIslands(job, px, py) {
  const { shape, index, hasIndex, vertexCount, triangleCount } = job;
  if (triangleCount === 0) return [];
  const keyToUid = new Map();
  const parent = new Int32Array(vertexCount);
  const rank = new Uint8Array(vertexCount);
  const vertexUid = new Int32Array(vertexCount);
  let uidCount = 0;
  for (let i = 0; i < vertexCount; i++) {
    const kx = roundHalfEven(px[i] * 4.0);
    const ky = roundHalfEven(py[i] * 4.0);
    const key = `${kx},${ky}`;
    let uid = keyToUid.get(key);
    if (uid === undefined) {
      uid = uidCount++;
      keyToUid.set(key, uid);
      parent[uid] = uid;
      rank[uid] = 0;
    }
    vertexUid[i] = uid;
  }

  function find(node) {
    let current = node;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]];
      current = parent[current];
    }
    return current;
  }

  function union(a, b) {
    let ra = find(a);
    let rb = find(b);
    if (ra === rb) return;
    if (rank[ra] < rank[rb]) {
      const swap = ra;
      ra = rb;
      rb = swap;
    }
    parent[rb] = ra;
    if (rank[ra] === rank[rb]) rank[ra] += 1;
  }

  for (let t = 0; t < triangleCount; t++) {
    const base = t * 3;
    const ia = hasIndex ? index[base] : base;
    const ib = hasIndex ? index[base + 1] : base + 1;
    const ic = hasIndex ? index[base + 2] : base + 2;
    const ua = vertexUid[ia];
    union(ua, vertexUid[ib]);
    union(ua, vertexUid[ic]);
  }

  const islands = new Map();
  for (let t = 0; t < triangleCount; t++) {
    const base = t * 3;
    const ia = hasIndex ? index[base] : base;
    const ib = hasIndex ? index[base + 1] : base + 1;
    const ic = hasIndex ? index[base + 2] : base + 2;
    const root = find(vertexUid[ia]);
    const ax = px[ia];
    const ay = py[ia];
    const bx = px[ib];
    const by = py[ib];
    const cx = px[ic];
    const cy = py[ic];
    const area = Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) * 0.5;
    let record = islands.get(root);
    if (record === undefined) {
      record = {
        shape,
        triangles: [],
        area: 0.0,
        x0: ax,
        y0: ay,
        x1: ax,
        y1: ay,
      };
      islands.set(root, record);
    }
    record.triangles.push(ax, ay, bx, by, cx, cy);
    record.area += area;
    if (ax < record.x0) record.x0 = ax;
    if (bx < record.x0) record.x0 = bx;
    if (cx < record.x0) record.x0 = cx;
    if (ax > record.x1) record.x1 = ax;
    if (bx > record.x1) record.x1 = bx;
    if (cx > record.x1) record.x1 = cx;
    if (ay < record.y0) record.y0 = ay;
    if (by < record.y0) record.y0 = by;
    if (cy < record.y0) record.y0 = cy;
    if (ay > record.y1) record.y1 = ay;
    if (by > record.y1) record.y1 = by;
    if (cy > record.y1) record.y1 = cy;
  }
  return Array.from(islands.values());
}

function filterAndDedupe(islands) {
  const filtered = [];
  for (const island of islands) {
    if (island.area < MIN_AREA) continue;
    const width = island.x1 - island.x0;
    const height = island.y1 - island.y0;
    if (Math.min(width, height) < MIN_SIDE) continue;
    filtered.push(island);
  }
  filtered.sort((a, b) => b.area - a.area);
  const unique = [];
  for (const island of filtered) {
    let duplicate = false;
    for (const kept of unique) {
      if (
        Math.abs(island.x0 - kept.x0) <= DUPLICATE_TOLERANCE &&
        Math.abs(island.y0 - kept.y0) <= DUPLICATE_TOLERANCE &&
        Math.abs(island.x1 - kept.x1) <= DUPLICATE_TOLERANCE &&
        Math.abs(island.y1 - kept.y1) <= DUPLICATE_TOLERANCE
      ) {
        duplicate = true;
        break;
      }
    }
    if (duplicate) continue;
    unique.push(island);
    if (unique.length > MAX_PIECES) {
      throw new Error('Hay más de 255 piezas; no caben en la rejilla.');
    }
  }
  return unique;
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const denom = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (denom === 0.0) return false;
  const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / denom;
  const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / denom;
  const l3 = 1.0 - l1 - l2;
  return l1 >= 0.0 && l2 >= 0.0 && l3 >= 0.0;
}

function rasterize(pieces, size) {
  const cols = Math.floor((size + CELL - 1) / CELL);
  const rows = cols;
  const grid = new Uint8Array(cols * rows);
  const order = pieces.slice().sort((a, b) => (
    (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0)
  ));
  let budget = MAX_RASTER_CELLS;
  for (const piece of order) {
    const pieceId = piece.id;
    const triangles = piece.triangles;
    for (let t = 0; t < triangles.length; t += 6) {
      const ax = triangles[t];
      const ay = triangles[t + 1];
      const bx = triangles[t + 2];
      const by = triangles[t + 3];
      const cx = triangles[t + 4];
      const cy = triangles[t + 5];
      const triX0 = Math.min(ax, bx, cx);
      const triX1 = Math.max(ax, bx, cx);
      const triY0 = Math.min(ay, by, cy);
      const triY1 = Math.max(ay, by, cy);
      const gx0 = Math.max(0, Math.floor(triX0 / CELL));
      const gx1 = Math.min(cols - 1, Math.floor(triX1 / CELL));
      const gy0 = Math.max(0, Math.floor(triY0 / CELL));
      const gy1 = Math.min(rows - 1, Math.floor(triY1 / CELL));
      if (gx1 < gx0 || gy1 < gy0) continue;
      const rowCells = gx1 - gx0 + 1;
      for (let gy = gy0; gy <= gy1; gy++) {
        if (budget < rowCells) throw new Error(TOO_COMPLEX);
        budget -= rowCells;
        const py = (gy + 0.5) * CELL;
        const row = gy * cols;
        for (let gx = gx0; gx <= gx1; gx++) {
          const px = (gx + 0.5) * CELL;
          if (pointInTriangle(px, py, ax, ay, bx, by, cx, cy)) {
            grid[row + gx] = pieceId;
          }
        }
      }
    }
  }
  return { cols, rows, grid };
}

function encodeBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) {
    const end = Math.min(i + BASE64_CHUNK, bytes.length);
    binary += String.fromCharCode.apply(null, bytes.subarray(i, end));
  }
  return btoa(binary);
}

/**
 * Calcula el documento parts.json (CONTRATO §4 bis) a partir de las primitivas pintables.
 * primitives: [{ shape: string, uv: Float32Array (pares u,v en convención glTF), index: Uint32Array|null }]
 */
export function buildParts(primitives, size = 2048) {
  const list = Array.isArray(primitives) ? primitives : [];
  const jobs = collectJobs(list);
  const raw = [];
  for (const job of jobs) {
    const { uv, vertexCount } = job;
    const px = new Float64Array(vertexCount);
    const py = new Float64Array(vertexCount);
    for (let i = 0; i < vertexCount; i++) {
      const u = uv[2 * i];
      const v = uv[2 * i + 1];
      if (!Number.isFinite(u) || !Number.isFinite(v)) {
        throw new Error('El modelo tiene coordenadas UV no finitas.');
      }
      px[i] = u * size;
      py[i] = v * size;
    }
    const islands = primitiveIslands(job, px, py);
    for (const island of islands) raw.push(island);
  }
  const pieces = filterAndDedupe(raw);
  for (let i = 0; i < pieces.length; i++) pieces[i].id = i + 1;
  const { cols, rows, grid } = rasterize(pieces, size);
  return {
    version: 1,
    size,
    cell: CELL,
    cols,
    rows,
    pieces: pieces.map((piece) => ({
      id: piece.id,
      shape: piece.shape,
      area: roundHalfEven(piece.area),
      bbox: [
        roundTo1(piece.x0),
        roundTo1(piece.y0),
        roundTo1(piece.x1),
        roundTo1(piece.y1),
      ],
    })),
    grid: encodeBase64(grid),
  };
}
