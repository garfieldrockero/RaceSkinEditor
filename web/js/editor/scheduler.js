// Agrupa las peticiones de redibujo: como mucho una llamada a fn por fotograma.

/**
 * @param {() => void} fn
 * @param {(callback: () => void) => void} [schedule] por defecto requestAnimationFrame
 * @returns {{ request(): void }}
 */
export function createRenderLoop(fn, schedule = (callback) => requestAnimationFrame(callback)) {
  let pending = false;
  const run = () => {
    // Antes de fn: una petición hecha durante el render va al fotograma siguiente.
    pending = false;
    fn();
  };
  return {
    request() {
      if (pending) return;
      pending = true;
      schedule(run);
    },
  };
}
