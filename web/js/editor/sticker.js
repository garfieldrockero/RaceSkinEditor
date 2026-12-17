// Geometría de los efectos opcionales de pegatina de una capa de texto.
// Las medidas de `ink` (en píxeles de plantilla) son distancias desde el anclaje a la tinta:
// { left, right, ascent, descent }, igual que devuelve measureText del editor.

/** ¿Tiene la capa alguno de los cuatro efectos activo? */
export function hasStickerEffects(sticker) {
  return Boolean(sticker && (sticker.plate || sticker.outline || sticker.cutBorder || sticker.shadow));
}

/**
 * Extensión de la pegatina en los ejes locales del texto, respecto al anclaje:
 * { minX, maxX, minY, maxY }. Sin efectos coincide exactamente con la caja de la tinta.
 * Incluye placa, contorno, borde recortado y sombra (desplazada y con margen para el desenfoque).
 * @param {{left:number,right:number,ascent:number,descent:number}} ink
 * @param {object} sticker resultado de normalizeTextSticker
 */
export function stickerBounds(ink, sticker) {
  const left = Number.isFinite(ink?.left) ? ink.left : 0;
  const right = Number.isFinite(ink?.right) ? ink.right : 0;
  const ascent = Number.isFinite(ink?.ascent) ? ink.ascent : 0;
  const descent = Number.isFinite(ink?.descent) ? ink.descent : 0;
  const textGrow = Math.max(
    sticker?.outline ? sticker.outline.width / 2 : 0,
    sticker?.cutBorder ? sticker.cutBorder.width / 2 : 0,
  );
  let minX = -left - textGrow;
  let maxX = right + textGrow;
  let minY = -ascent - textGrow;
  let maxY = descent + textGrow;
  const union = (x0, y0, x1, y1) => {
    minX = Math.min(minX, x0);
    maxX = Math.max(maxX, x1);
    minY = Math.min(minY, y0);
    maxY = Math.max(maxY, y1);
  };
  if (sticker?.plate) {
    const pad = sticker.plate.padding + (sticker.cutBorder ? sticker.cutBorder.width / 2 : 0);
    union(-left - pad, -ascent - pad, right + pad, descent + pad);
  }
  if (sticker?.shadow && sticker.shadow.opacity > 0) {
    const spread = sticker.shadow.blur * 2; // margen holgado para el desenfoque
    const sx = sticker.shadow.dx;
    const sy = sticker.shadow.dy;
    union(minX + sx - spread, minY + sy - spread, maxX + sx + spread, maxY + sy + spread);
  }
  return { minX, maxX, minY, maxY };
}
