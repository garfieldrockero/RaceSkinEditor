// Agrupa los autoguardados: como mucho uno cada `interval` ms, con el último documento, y nunca mientras
// isBusy() (un trazo a medias). Las escrituras van en serie. No sabe nada de IndexedDB: llama a save().

/**
 * @param {object} options
 *   save(key, doc) -> Promise; isBusy() -> bool; interval y settle en ms (settle: espera mínima tras un
 *   cambio); onSaved(key) y onError(error).
 */
export function createAutosaver({
  save, isBusy = () => false, interval = 2000, settle = 300, onSaved = () => {}, onError = () => {},
}) {
  let pending = null; // { key, doc }
  let timer = 0;
  let last = -Infinity;
  let chain = Promise.resolve();

  function write() {
    const job = pending;
    pending = null;
    last = performance.now();
    chain = chain.then(() => save(job.key, job.doc)).then(() => onSaved(job.key), onError)
      .catch((e) => console.error(e));
    return chain;
  }

  function arm(wait) {
    timer = setTimeout(() => {
      timer = 0;
      if (!pending) return;
      if (isBusy()) arm(settle);
      else write();
    }, wait);
  }

  function disarm() {
    clearTimeout(timer);
    timer = 0;
  }

  return {
    schedule(key, doc) {
      // El trabajo pendiente de otro coche no se puede sustituir: se escribe ya.
      if (pending && pending.key !== key) write();
      pending = { key, doc };
      if (!timer) arm(Math.max(settle, last + interval - performance.now()));
    },
    /** Escribe ya lo pendiente y espera a que termine todo. */
    flush() {
      disarm();
      return pending ? write() : chain;
    },
    get pending() {
      return pending !== null;
    },
  };
}
