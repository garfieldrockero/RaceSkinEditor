// Huecos para el dorsal: las componentes conexas opacas de numbers.png.

const ALPHA_MIN = 128;

/**
 * @param {{width: number, height: number, data: Uint8ClampedArray}} imageData numbers.png, a la escala
 *   que sea (normalmente 512 x 512)
 * @param {number} templateSize lado de la plantilla
 * @param {{minArea?: number}} [options] área opaca mínima, en píxeles de plantilla al cuadrado
 * @returns {Array<{x: number, y: number, w: number, h: number}>} en píxeles de plantilla, mayor primero
 */
export function findSlots(imageData, templateSize, { minArea = 1600 } = {}) {
  const { width, height, data } = imageData;
  if (!(width >= 1 && height >= 1) || data.length < width * height * 4 || !(templateSize > 0)) {
    throw new TypeError('Imagen de huecos no válida.');
  }
  const scaleX = templateSize / width;
  const scaleY = templateSize / height;
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height); // cada píxel entra como mucho una vez
  const slots = [];
  let top = 0;

  const visit = (i) => {
    if (seen[i] || data[i * 4 + 3] < ALPHA_MIN) return;
    seen[i] = 1;
    stack[top++] = i;
  };

  for (let start = 0; start < seen.length; start++) {
    visit(start);
    if (top === 0) continue;
    let count = 0;
    let x0 = width;
    let y0 = height;
    let x1 = 0;
    let y1 = 0;
    while (top > 0) {
      const i = stack[--top];
      const x = i % width;
      const y = (i - x) / width;
      count++;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      if (x > 0) visit(i - 1);
      if (x < width - 1) visit(i + 1);
      if (y > 0) visit(i - width);
      if (y < height - 1) visit(i + width);
    }
    if (count * scaleX * scaleY < minArea) continue;
    slots.push({
      x: Math.round(x0 * scaleX),
      y: Math.round(y0 * scaleY),
      w: Math.round((x1 - x0 + 1) * scaleX),
      h: Math.round((y1 - y0 + 1) * scaleY),
    });
  }
  return slots.sort((a, b) => b.w * b.h - a.w * a.h || a.y - b.y || a.x - b.x);
}

/**
 * Giro del dorsal en un hueco. El que cruza el eje y = mirrorC (el morro) va a 90 grados, como la «E»
 * oficial del morro del Formula Vee. De una pareja reflejada respecto al eje, el de arriba va a 180 y el
 * de abajo a 0; sin pareja o sin eje, 0.
 * Deducido del texto oficial junto a los huecos; falta verlo en el simulador.
 * @returns {0|90|180}
 */
export function slotRotation(slot, slots, mirrorC) {
  if (!Number.isFinite(mirrorC)) return 0;
  const cx = slot.x + slot.w / 2;
  const cy = slot.y + slot.h / 2;
  if (Math.abs(cy - mirrorC) < slot.h / 2) return 90;
  if (cy >= mirrorC) return 0;
  const tolerance = Math.max(16, Math.min(slot.w, slot.h) / 4);
  const paired = slots.some((other) => {
    const otherY = other.y + other.h / 2;
    return otherY > mirrorC
      && Math.abs(other.x + other.w / 2 - cx) <= tolerance
      && Math.abs(otherY - (2 * mirrorC - cy)) <= tolerance
      && Math.abs(other.w - slot.w) <= tolerance
      && Math.abs(other.h - slot.h) <= tolerance;
  });
  return paired ? 180 : 0;
}
