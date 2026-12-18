import { h } from './dom.js';
import { exportNames } from '../io/files.js';
import { attachTooltip } from './tooltips.js';
import { TOOLTIPS } from './help-texts.js';

export function fillCarList(container, cars, currentKey) {
  container.replaceChildren(
    ...cars.map((car) =>
      h('label', { class: 'option' },
        h('input', { type: 'radio', name: 'car', value: car.key, checked: car.key === currentKey }),
        h('span', { text: car.name }))));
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

// bindExport(dialog, { initialId, onExport(kind, id, ownNumber, decal), onOwnNumber(checked),
// onDecal(checked) })
//   kind: 'tga' | 'zip'. onExport -> Promise<{ message, path: string|null }>; se llama sin esperas previas
//   porque el selector de carpeta necesita la activación del clic.
//   -> { reset(ownNumber, path, decal) }  (al abrir un coche; path es la carpeta de iRacing o null)
export function bindExport(dialog, { initialId, onExport, onOwnNumber, onDecal }) {
  const input = dialog.querySelector('#export-customer');
  const own = dialog.querySelector('#export-own-number');
  const decal = dialog.querySelector('#export-decal');
  const error = dialog.querySelector('#export-customer-error');
  const paintOut = dialog.querySelector('[data-field="export-paint"]');
  const specOut = dialog.querySelector('[data-field="export-spec"]');
  const decalOut = dialog.querySelector('[data-field="export-decal"]');
  const decalLabel = dialog.querySelector('[data-field="export-decal-label"]');
  const status = dialog.querySelector('[data-field="export-status"]');
  const pathBox = dialog.querySelector('[data-field="export-path-box"]');
  const pathOut = dialog.querySelector('[data-field="export-path"]');
  const stepDownload = dialog.querySelector('[data-field="export-step-download"]');
  const stepCopy = dialog.querySelector('[data-field="export-step-copy"]');
  const mainButton = dialog.querySelector('[data-export-action="tga"]');
  const copy = dialog.querySelector('[data-action="copy-path"]');
  const buttons = dialog.querySelectorAll('[data-export-action]');
  let busy = false;
  let carPath = null;

  if (decal) attachTooltip(decal, TOOLTIPS.exportDecal, { sides: ['top', 'bottom'] });

  const sync = () => {
    const value = input.value;
    const valid = /^[0-9]{1,9}$/.test(value);
    const wrong = value !== '' && !valid;
    if (wrong) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    error.hidden = !wrong;
    const ownNumber = own.checked;
    const withDecal = Boolean(decal?.checked);
    const names = valid
      ? exportNames(value, { ownNumber, decal: withDecal })
      : {
        paint: `${ownNumber ? 'car_num' : 'car'}_<tu ID>.tga`,
        spec: 'car_spec_<tu ID>.tga',
        ...(withDecal ? { decal: 'car_decal_<tu ID>.tga' } : {}),
      };
    paintOut.textContent = names.paint;
    specOut.textContent = names.spec;
    const showDecal = Boolean(names.decal);
    if (decalOut) {
      decalOut.textContent = names.decal ?? '';
      decalOut.hidden = !showDecal;
    }
    if (decalLabel) decalLabel.hidden = !showDecal;
    if (mainButton) {
      mainButton.textContent = withDecal
        ? 'Descargar pintura, acabado y decal'
        : 'Descargar pintura y acabado';
    }
    if (stepDownload) {
      stepDownload.textContent = withDecal
        ? 'Descarga la pintura, el acabado y el decal.'
        : 'Descarga la pintura y el acabado.';
    }
    for (const btn of buttons) btn.disabled = busy || !valid;
  };

  const showPath = (path) => {
    // La ruta se parte por las barras, no a mitad de palabra; `textContent` no cambia.
    pathOut.replaceChildren(...(path ?? '').split(/(?<=\\)/).flatMap((part) => [part, h('wbr')]));
    pathBox.hidden = !path;
    stepCopy.textContent = path
      ? 'Cópialos a esta carpeta de tu PC:'
      : 'Cópialos a la carpeta de tu coche, dentro de Documentos\\iRacing\\paint.';
  };

  const clearResult = () => {
    status.textContent = '';
  };

  input.value = /^[0-9]{1,9}$/.test(initialId) ? initialId : '';
  input.addEventListener('input', () => {
    clearResult();
    sync();
  });
  own.addEventListener('change', () => {
    onOwnNumber?.(own.checked);
    clearResult();
    sync();
  });
  decal?.addEventListener('change', () => {
    onDecal?.(decal.checked);
    clearResult();
    sync();
  });
  sync();

  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(pathOut.textContent);
      status.textContent = 'Ruta copiada.';
    } catch (_e) {
      status.textContent = 'Selecciona la ruta y cópiala.';
    }
  });

  for (const btn of buttons) {
    btn.addEventListener('click', async () => {
      busy = true;
      clearResult();
      status.textContent = 'Exportando…';
      sync();
      try {
        const result = await onExport(btn.dataset.exportAction, input.value, own.checked, Boolean(decal?.checked));
        status.textContent = result.message;
        showPath(result.path ?? carPath);
      } catch (e) {
        status.textContent = `No se pudo exportar: ${e.message}`;
      } finally {
        busy = false;
        sync();
      }
    });
  }

  return {
    reset(ownNumber, path, decalEnabled = false) {
      own.checked = Boolean(ownNumber);
      if (decal) decal.checked = Boolean(decalEnabled);
      carPath = path ?? null;
      clearResult();
      showPath(carPath);
      sync();
    },
  };
}

// confirmDialog(dialog, { title, message, accept }) -> Promise<boolean>. Cerrar de cualquier otra forma
// (Escape, fondo, «Cancelar») es que no.
export function confirmDialog(dialog, { title, message, accept }) {
  const yes = dialog.querySelector('[data-confirm]');
  dialog.querySelector('[data-field="confirm-title"]').textContent = title;
  dialog.querySelector('[data-field="confirm-message"]').textContent = message;
  yes.textContent = accept;
  return new Promise((resolve) => {
    let answer = false;
    const onYes = () => {
      answer = true;
      dialog.close();
    };
    yes.addEventListener('click', onYes);
    dialog.addEventListener('close', () => {
      yes.removeEventListener('click', onYes);
      resolve(answer);
    }, { once: true });
    dialog.showModal();
  });
}

const isProjectName = (name) => name.toLowerCase().endsWith('.skinproj');

// bindImport(dialog, { onImport(file, mode) -> Promise<boolean> })
//   mode: 'layer' | 'base' | 'project'. onImport devuelve false si la persona se echó atrás; si lanza, se
//   muestra el mensaje y el diálogo sigue abierto.
export function bindImport(dialog, { onImport }) {
  const input = dialog.querySelector('#import-file');
  const name = dialog.querySelector('[data-field="import-file-name"]');
  const status = dialog.querySelector('[data-field="import-status"]');
  const button = dialog.querySelector('[data-import-action]');
  const radios = [...dialog.querySelectorAll('input[name="import-mode"]')];
  let busy = false;

  // El tipo de fichero decide qué formas de usarlo tienen sentido.
  const sync = () => {
    const file = input.files[0];
    name.textContent = file ? file.name : 'Ningún archivo elegido';
    for (const radio of radios) {
      radio.disabled = Boolean(file) && (radio.value === 'project') !== isProjectName(file.name);
    }
    if (radios.find((radio) => radio.checked)?.disabled) radios.find((radio) => !radio.disabled).checked = true;
    button.disabled = busy || !file;
  };

  input.addEventListener('change', () => {
    status.textContent = '';
    sync();
  });
  dialog.addEventListener('close', () => {
    if (busy) return;
    input.value = '';
    status.textContent = '';
    sync();
  });
  button.addEventListener('click', async () => {
    const file = input.files[0];
    const mode = radios.find((radio) => radio.checked)?.value;
    if (!file || busy) return;
    busy = true;
    status.textContent = 'Importando…';
    sync();
    let done = false;
    try {
      done = await onImport(file, mode);
      status.textContent = '';
    } catch (e) {
      status.textContent = `No se pudo importar: ${e.message}`;
    } finally {
      busy = false;
      sync();
    }
    if (done) dialog.close();
  });
  sync();
}
