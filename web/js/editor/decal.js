// Capa decal opcional de Trading Paints: los logos, textos y el dorsal (tipo image y text) salen
// en un TGA aparte y la pintura se compone sin ellos.
//
// El compositor no sabe nada de esto: se le pasa un estado con el documento filtrado.

const DECAL_TYPES = new Set(['image', 'text']);

/** ¿Es una capa que va a la capa decal (image o text)? */
export function isDecalLayer(layer) {
  return layer !== null && typeof layer === 'object' && DECAL_TYPES.has(layer.type);
}

/**
 * Separa el documento de pintura en dos documentos filtrados:
 * - paintDoc: sin las capas visibles de tipo image o text (las ocultas se quedan como estaban);
 * - decalDoc: solo las capas visibles de tipo image o text;
 * - hasDecal: si queda alguna capa para el decal.
 *
 * No modifica el documento original ni duplica el dibujo: el compositor compone cada uno.
 * @param {object} doc documento del proyecto en memoria
 * @returns {{ paintDoc: object, decalDoc: object, hasDecal: boolean }}
 */
export function splitDecalDoc(doc) {
  const layers = Array.isArray(doc?.layers) ? doc.layers : [];
  const paint = [];
  const decal = [];
  for (const layer of layers) {
    if (layer?.visible && isDecalLayer(layer)) decal.push(layer);
    else paint.push(layer);
  }
  return {
    paintDoc: { ...doc, layers: paint },
    decalDoc: { ...doc, layers: decal },
    hasDecal: decal.length > 0,
  };
}
