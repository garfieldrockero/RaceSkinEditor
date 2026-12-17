// Diálogo «Modelo 3D»: elegir el modelo del coche y qué materiales se pintan.
import { h } from './dom.js';

const PICK_LABEL = 'Elige el modelo (.glb, o .gltf con su .bin, u .obj)';
const PICK_AGAIN = 'Elegir otro modelo…';
const READ_TEXT = 'Leyendo el fichero…';
const PHASE_TEXT = {
  check: 'Comprobando…',
  mount: 'Montando el 3D…',
  parts: 'Calculando piezas…',
  done: 'Listo',
};
const PHASE_PERCENT = { check: 40, mount: 55, parts: 90, done: 100 };
const READ_MAX_PERCENT = 40;
const HIDE_DELAY_MS = 600;

function nextFrame() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 0);
  });
}

function clampPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(100, number));
}

// Barra de progreso con role=progressbar. `root` contiene [data-field="model-progress-bar"],
// [data-field="model-progress-fill"] y [data-field="model-progress-text"].
export function createModelProgress(root) {
  const bar = root?.querySelector?.('[data-field="model-progress-bar"]') ?? null;
  const fill = root?.querySelector?.('[data-field="model-progress-fill"]') ?? null;
  const textEl = root?.querySelector?.('[data-field="model-progress-text"]') ?? null;
  let lastPercent = null;

  function show(text, percent) {
    if (!root) return;
    const value = clampPercent(percent);
    const label = text == null ? '' : String(text);
    root.hidden = false;
    if (textEl) textEl.textContent = label;
    if (bar) {
      bar.setAttribute('aria-valuenow', String(Math.round(value)));
      bar.setAttribute('aria-valuetext', label);
    }
    if (fill && value !== lastPercent) {
      fill.style.setProperty('--model-progress', `${value}%`);
      lastPercent = value;
    }
  }

  function reset() {
    lastPercent = 0;
    if (!root) return;
    root.hidden = true;
    if (fill) fill.style.setProperty('--model-progress', '0%');
    if (bar) {
      bar.setAttribute('aria-valuenow', '0');
      bar.setAttribute('aria-valuetext', '');
    }
    if (textEl) textEl.textContent = '';
  }

  return {
    reset,
    show,
    async step(text, percent) {
      show(text, percent);
      await nextFrame();
    },
    hide() {
      if (root) root.hidden = true;
    },
  };
}

function partOption(material) {
  const name = String(material?.name ?? '');
  const share = Number(material?.share) || 0;
  const triangles = Number(material?.triangles) || 0;
  const meta = `${Math.round(share * 100)} % de la hoja · ${triangles} triángulos`;
  return h('label', { class: 'option model-part' },
    h('input', { type: 'checkbox', value: name, checked: Boolean(material?.paint) }),
    h('span', { class: 'model-part-text' },
      h('span', { class: 'model-part-name', text: name }),
      h('span', { class: 'hint', text: meta })));
}

// bindModelDialog(root, handlers)
//   handlers: { onOpen?, onFiles(files, progress) -> Promise, onToggle(names), onSave(names) -> Promise,
//               onRemove() -> Promise, onCancel() }
export function bindModelDialog(root, handlers = {}) {
  const dialog = root?.matches?.('#dlg-model') ? root : root?.querySelector?.('#dlg-model');
  if (!dialog) throw new Error('No se encontró el diálogo Modelo 3D.');
  const openButtons = root?.matches?.('#dlg-model')
    ? document.querySelectorAll('[data-open-model]')
    : root.querySelectorAll('[data-open-model]');
  const carNameEl = dialog.querySelector('[data-field="model-car"]');
  const label = dialog.querySelector('[data-field="model-file-label"]');
  const input = dialog.querySelector('[data-field="model-file"]');
  const status = dialog.querySelector('[data-field="model-status"]');
  const parts = dialog.querySelector('[data-field="model-parts"]');
  const list = dialog.querySelector('[data-field="model-part-list"]');
  const removeButton = dialog.querySelector('[data-model-action="remove"]');
  const saveButton = dialog.querySelector('[data-model-action="save"]');
  const progressBar = createModelProgress(dialog.querySelector('[data-field="model-progress"]'));
  let loaded = false;
  let hasModel = false;
  let busy = false;
  let closedByAction = false;
  let hideTimer = null;
  let lastReadPercent = -1;

  const checkedNames = () =>
    [...list.querySelectorAll('input[type="checkbox"]:checked')].map((box) => box.value);

  function clearHideTimer() {
    if (hideTimer !== null) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function updateLabel() {
    if (label) label.textContent = hasModel ? PICK_AGAIN : PICK_LABEL;
  }

  const progress = {
    reset() {
      lastReadPercent = -1;
      progressBar.reset();
    },
    read(fraction) {
      const value = Math.max(0, Math.min(1, Number(fraction) || 0));
      const percent = value * READ_MAX_PERCENT;
      const rounded = Math.round(percent);
      if (rounded === lastReadPercent) return;
      lastReadPercent = rounded;
      progressBar.show(READ_TEXT, percent);
    },
    stage(name) {
      const text = PHASE_TEXT[name];
      if (text === undefined) return Promise.resolve();
      return progressBar.step(text, PHASE_PERCENT[name]);
    },
    hide: () => progressBar.hide(),
  };

  function sync() {
    if (input) input.disabled = busy;
    saveButton.disabled = busy || !loaded || checkedNames().length === 0;
    if (removeButton) removeButton.disabled = busy;
  }

  function setStatus(text, isError = false) {
    status.textContent = text ?? '';
    status.classList.toggle('is-error', Boolean(isError));
  }

  function showParts(materials = []) {
    const items = Array.isArray(materials) ? materials : [];
    loaded = true;
    hasModel = true;
    updateLabel();
    list.replaceChildren();
    for (const material of items) list.append(partOption(material));
    parts.hidden = false;
    if (!items.some((material) => Number(material?.share) > 0)) {
      setStatus('Este modelo no tiene UV en la hoja: no se podrá pintar.', true);
    } else {
      setStatus('', false);
    }
    sync();
  }

  function open({ carName = '', hasSaved = false } = {}) {
    clearHideTimer();
    loaded = false;
    hasModel = Boolean(hasSaved);
    busy = false;
    closedByAction = false;
    carNameEl.textContent = String(carName ?? '');
    updateLabel();
    setStatus('', false);
    input.value = '';
    list.replaceChildren();
    parts.hidden = true;
    progress.reset();
    if (removeButton) removeButton.hidden = !hasSaved;
    saveButton.disabled = true;
    sync();
    if (!dialog.open) dialog.showModal();
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  for (const button of openButtons) {
    button.addEventListener('click', () => handlers.onOpen?.());
  }

  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.value = '';
    clearHideTimer();
    saveButton.disabled = true;
    busy = true;
    loaded = false;
    setStatus('Cargando…', false);
    sync();
    progress.reset();
    progressBar.show(READ_TEXT, 0);
    try {
      await handlers.onFiles?.(files, progress);
      loaded = true;
      await progress.stage('done');
      clearHideTimer();
      hideTimer = setTimeout(() => {
        hideTimer = null;
        progressBar.hide();
      }, HIDE_DELAY_MS);
    } catch (error) {
      loaded = false;
      progressBar.hide();
      setStatus(error?.message ?? String(error), true);
    } finally {
      busy = false;
      sync();
    }
  });

  list.addEventListener('change', () => {
    handlers.onToggle?.(checkedNames());
    sync();
  });

  saveButton.addEventListener('click', async () => {
    if (saveButton.disabled || busy) return;
    busy = true;
    setStatus('', false);
    sync();
    try {
      await handlers.onSave?.(checkedNames());
      closedByAction = true;
      close();
    } catch (error) {
      setStatus(error?.message ?? String(error), true);
    } finally {
      busy = false;
      sync();
    }
  });

  removeButton?.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    setStatus('', false);
    sync();
    try {
      await handlers.onRemove?.();
      closedByAction = true;
      close();
    } catch (error) {
      setStatus(error?.message ?? String(error), true);
    } finally {
      busy = false;
      sync();
    }
  });

  dialog.addEventListener('close', () => {
    clearHideTimer();
    progressBar.hide();
    if (!closedByAction) handlers.onCancel?.();
  });

  return { open, showParts, setStatus, close };
}
