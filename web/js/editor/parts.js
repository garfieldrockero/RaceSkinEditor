// Piezas del coche (parts.json): validación, consulta por rejilla y líneas de referencia.
// Funciones puras, sin DOM. Un fichero corrupto o ajeno devuelve null y nunca lanza.

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isIntegerInRange(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function validatePiece(raw, index) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.id !== index + 1) return null;
  if (typeof raw.shape !== 'string' || raw.shape.length > 64) return null;
  if (!isFiniteNumber(raw.area)) return null;
  if (!Array.isArray(raw.bbox) || raw.bbox.length !== 4) return null;
  const [x0, y0, x1, y1] = raw.bbox;
  if (!isFiniteNumber(x0) || !isFiniteNumber(y0) || !isFiniteNumber(x1) || !isFiniteNumber(y1)) return null;
  if (!(x0 < x1) || !(y0 < y1)) return null;
  return { id: raw.id, shape: raw.shape, area: raw.area, bbox: [x0, y0, x1, y1] };
}

// Valida antes de reservar memoria; ante cualquier fallo devuelve null.
export function parseParts(data) {
  try {
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
    if (data.version !== 1) return null;
    if (!isIntegerInRange(data.size, 64, 8192)) return null;
    if (!isIntegerInRange(data.cell, 4, 64)) return null;
    const side = Math.ceil(data.size / data.cell);
    if (data.cols !== side || data.rows !== side) return null;
    const cells = side * side;
    if (cells > 65536) return null;
    if (!Array.isArray(data.pieces) || data.pieces.length > 255) return null;
    const pieces = [];
    for (let i = 0; i < data.pieces.length; i++) {
      const piece = validatePiece(data.pieces[i], i);
      if (!piece) return null;
      pieces.push(piece);
    }
    if (typeof data.grid !== 'string') return null;
    const maxLength = 4 * Math.ceil(cells / 3);
    if (data.grid.length > maxLength) return null;
    const decoded = atob(data.grid);
    if (decoded.length !== cells) return null;
    for (let i = 0; i < cells; i++) {
      if (decoded.charCodeAt(i) > pieces.length) return null;
    }
    const grid = new Uint8Array(cells);
    for (let i = 0; i < cells; i++) grid[i] = decoded.charCodeAt(i);
    return { size: data.size, cell: data.cell, cols: side, rows: side, pieces, grid };
  } catch (_error) {
    return null;
  }
}

// Pieza de la celda que contiene (x, y); fuera de la hoja o en celda 0 devuelve null.
export function pieceAt(parts, x, y) {
  if (!parts || typeof parts !== 'object') return null;
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) return null;
  if (!parts.grid || !Array.isArray(parts.pieces)) return null;
  if (x < 0 || y < 0 || x >= parts.size || y >= parts.size) return null;
  const gx = Math.floor(x / parts.cell);
  const gy = Math.floor(y / parts.cell);
  if (!(gx >= 0 && gy >= 0 && gx < parts.cols && gy < parts.rows)) return null;
  const id = parts.grid[gy * parts.cols + gx];
  if (!id) return null;
  return parts.pieces[id - 1] ?? null;
}

// Centro de la caja de la pieza.
export function pieceCenter(piece) {
  return {
    x: (piece.bbox[0] + piece.bbox[2]) / 2,
    y: (piece.bbox[1] + piece.bbox[3]) / 2,
  };
}

// Copia de las líneas con el centro de la pieza bajo (x, y); sin pieza devuelve las mismas líneas.
export function withPieceLines(lines, parts, x, y) {
  const piece = pieceAt(parts, x, y);
  if (!piece) return lines;
  const center = pieceCenter(piece);
  const xs = Array.isArray(lines?.xs) ? [...lines.xs] : [];
  const ys = Array.isArray(lines?.ys) ? [...lines.ys] : [];
  xs.push(center.x);
  ys.push(center.y);
  return { xs, ys };
}
