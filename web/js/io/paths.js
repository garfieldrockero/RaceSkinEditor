// Rutas que llegan dentro de ficheros de datos (los `extras` de un GLB).

// Nombre plano dentro de textures/: sin «%», barras, puntos ni espacios que el analizador de URL
// pueda convertir en otra ruta (%2e%2e equivale a .. y los saltos de línea se eliminan).
const TEXTURE_PATH_RE = /^textures\/[A-Za-z0-9_-]+\.png$/;

export function isTexturePath(path) {
  return typeof path === 'string' && TEXTURE_PATH_RE.test(path);
}
