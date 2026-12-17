// Estado compartido del candado «Mantener proporción» al cambiar el tamaño de una capa.
// Se recuerda en localStorage con la misma convención que el resto de la UI: prefijo «skins.» y
// sin fallar si el almacenamiento no está disponible. Activado por defecto: no.

const KEY = 'aspect-lock';

function recall() {
  try {
    return localStorage.getItem(`skins.${KEY}`) ?? '';
  } catch (_e) {
    return '';
  }
}

function remember(value) {
  try {
    localStorage.setItem(`skins.${KEY}`, value);
  } catch (_e) {
    // Sin almacenamiento no se recuerda, nada más.
  }
}

let locked = recall() === '1';
const listeners = new Set();

/** ¿Está activado «Mantener proporción»? */
export function isLocked() {
  return locked;
}

/** Cambia el estado, lo recuerda y avisa a los suscriptores. Devuelve el estado resultante. */
export function setLocked(value) {
  const next = Boolean(value);
  remember(next ? '1' : '0');
  if (next === locked) return locked;
  locked = next;
  for (const listener of [...listeners]) {
    try {
      listener(locked);
    } catch (e) {
      console.error(e);
    }
  }
  return locked;
}

/** Suscribe un oyente a los cambios de estado. Devuelve una función para cancelar la suscripción. */
export function onChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Parche de `props` para un campo de tamaño (`w` o `h`). Si la capa tenía los dos lados positivos,
 * ajusta el otro lado con la proporción actual y lo redondea a píxel entero; si no, deja solo el
 * lado editado. `props` es la capa al empezar el gesto, para que el redondeo no desvíe la proporción
 * mientras se teclean varias cifras.
 */
export function scaleWithAspect(props, key, value) {
  if (key !== 'w' && key !== 'h') return { [key]: value };
  const other = key === 'w' ? 'h' : 'w';
  const from = Number(props[key]);
  const to = Number(props[other]);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from <= 0 || to <= 0) return { [key]: value };
  const scaled = Math.round((value * to) / from);
  return { [key]: value, [other]: Math.max(0, scaled) };
}
