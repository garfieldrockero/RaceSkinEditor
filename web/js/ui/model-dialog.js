// Diálogo «Modelo 3D»: elegir el modelo del coche y qué materiales se pintan.
import { h } from './dom.js';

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
//   handlers: { onOpen?, onFiles(files) -> Promise, onToggle(names), onSave(names) -> Promise,
//               onRemove() -> Promise, onCancel() }
export function bindModelDialog(root, handlers = {}) {
  const dialog = root?.matches?.('#dlg-model') ? root : root?.querySelector?.('#dlg-model');
  if (!dialog) throw new Error('No se encontró el diálogo Modelo 3D.');
  const openButtons = root?.matches?.('#dlg-model')
    ? document.querySelectorAll('[data-open-model]')
    : root.querySelectorAll('[data-open-model]');
  const carNameEl = dialog.querySelector('[data-field="model-car"]');
  const input = dialog.querySelector('[data-field="model-file"]');
  const status = dialog.querySelector('[data-field="model-status"]');
  const parts = dialog.querySelector('[data-field="model-parts"]');
  const list = dialog.querySelector('[data-field="model-part-list"]');
  const removeButton = dialog.querySelector('[data-model-action="remove"]');
  const saveButton = dialog.querySelector('[data-model-action="save"]');
  let loaded = false;
  let busy = false;
  let closedByAction = false;

  const checkedNames = () =>
    [...list.querySelectorAll('input[type="checkbox"]:checked')].map((box) => box.value);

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
    loaded = false;
    busy = false;
    closedByAction = false;
    carNameEl.textContent = String(carName ?? '');
    setStatus('', false);
    input.value = '';
    list.replaceChildren();
    parts.hidden = true;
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
    saveButton.disabled = true;
    busy = true;
    loaded = false;
    setStatus('Cargando…', false);
    sync();
    try {
      await handlers.onFiles?.([...input.files]);
      loaded = true;
    } catch (error) {
      loaded = false;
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
    if (!closedByAction) handlers.onCancel?.();
  });

  return { open, showParts, setStatus, close };
}
