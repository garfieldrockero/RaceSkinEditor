import { h } from './dom.js';
import { exportNames } from '../io/files.js';

export function fillCarList(container, cars, currentKey) {
  container.replaceChildren(
    ...cars.map((car) =>
      h('label', { class: 'option' },
        h('input', { type: 'radio', name: 'car', value: car.key, checked: car.key === currentKey }),
        h('span', { text: car.name }),
        h('span', { class: 'option-meta', text: `${car.paintSize} px` }))));
}

// Abrir y cerrar los <dialog>.
export function bindDialogs(root) {
  for (const btn of root.querySelectorAll('[data-open-dialog]')) {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.openDialog)?.showModal();
    });
  }
  for (const btn of root.querySelectorAll('[data-close-dialog]')) {
    btn.addEventListener('click', () => btn.closest('dialog')?.close());
  }
  for (const dialog of root.querySelectorAll('dialog')) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  }
}

// bindExport(dialog, { initialId, onExport(kind, id) -> Promise<string> })
//   kind: 'paint' | 'spec' | 'zip'. onExport devuelve el mensaje de resultado.
export function bindExport(dialog, { initialId, onExport }) {
  const input = dialog.querySelector('#export-customer');
  const error = dialog.querySelector('#export-customer-error');
  const paintOut = dialog.querySelector('[data-field="export-paint"]');
  const specOut = dialog.querySelector('[data-field="export-spec"]');
  const status = dialog.querySelector('[data-field="export-status"]');
  const buttons = dialog.querySelectorAll('[data-export-action]');
  let busy = false;

  const sync = () => {
    const value = input.value;
    const valid = /^[0-9]{1,9}$/.test(value);
    const wrong = value !== '' && !valid;
    if (wrong) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    error.hidden = !wrong;
    const names = valid ? exportNames(value) : { paint: 'car_<id>.tga', spec: 'car_spec_<id>.tga' };
    paintOut.textContent = names.paint;
    specOut.textContent = names.spec;
    for (const btn of buttons) btn.disabled = busy || !valid;
  };

  input.value = /^[0-9]{1,9}$/.test(initialId) ? initialId : '';
  input.addEventListener('input', () => {
    status.textContent = '';
    sync();
  });
  sync();

  for (const btn of buttons) {
    btn.addEventListener('click', async () => {
      busy = true;
      status.textContent = 'Exportando…';
      sync();
      try {
        status.textContent = await onExport(btn.dataset.exportAction, input.value);
      } catch (e) {
        status.textContent = `No se pudo exportar: ${e.message}`;
      } finally {
        busy = false;
        sync();
      }
    });
  }
}
