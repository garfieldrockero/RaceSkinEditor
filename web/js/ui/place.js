// Dónde poner una burbuja junto a un control. Función pura: se prueba con números.

/**
 * Posición de una caja de `size` ({width, height}) junto a `anchor` (un DOMRect o
 * {top, left, right, bottom, width, height}) dentro de `viewport` ({width, height}).
 * Prueba los lados en orden; vale el primero en el que cabe en su eje. En el otro eje se alinea
 * (`align`: 'start'|'center'|'end') y se recorta al margen. Devuelve { x, y, side }; si no cabe en
 * ninguno, side 'none' y abajo a la derecha.
 */
export function placeBox(anchor, size, viewport,
  { sides = ['bottom', 'top', 'right', 'left'], align = 'center', gap = 8, margin = 8 } = {}) {
  const space = {
    top: anchor.top, bottom: viewport.height - anchor.bottom,
    left: anchor.left, right: viewport.width - anchor.right,
  };
  const along = (start, end, length, total) => {
    let at = (start + end - length) / 2;
    if (align === 'start') at = start;
    else if (align === 'end') at = end - length;
    return Math.max(margin, Math.min(at, total - length - margin));
  };

  for (const side of sides) {
    const vertical = side === 'top' || side === 'bottom';
    if (space[side] < (vertical ? size.height : size.width) + gap + margin) continue;
    if (vertical) {
      return {
        x: along(anchor.left, anchor.right, size.width, viewport.width),
        y: side === 'bottom' ? anchor.bottom + gap : anchor.top - gap - size.height,
        side,
      };
    }
    return {
      x: side === 'right' ? anchor.right + gap : anchor.left - gap - size.width,
      y: along(anchor.top, anchor.bottom, size.height, viewport.height),
      side,
    };
  }
  return { x: viewport.width - size.width - margin, y: viewport.height - size.height - 48, side: 'none' };
}
