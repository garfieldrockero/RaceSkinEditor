import { h } from './dom.js';
import { MOCK_CARS } from './mock.js';

export function fillCarList(container, cars, currentKey) {
  container.replaceChildren(
    ...cars.map((car) =>
      h('label', { class: 'option' },
        h('input', {
          type: 'radio',
          name: 'car',
          value: car.key,
          checked: car.key === currentKey || undefined,
        }),
        h('span', { text: car.name }),
        h('span', { class: 'option-meta', text: `${car.paintSize} px` }))),
  );
}

// bindDialogs(root, handlers)
export function bindDialogs(root, handlers) {
  for (const btn of root.querySelectorAll('[data-open-dialog]')) {
    btn.addEventListener('click', () => {
      const dialog = document.getElementById(btn.dataset.openDialog);
      if (dialog) dialog.showModal();
    });
  }

  for (const btn of root.querySelectorAll('[data-close-dialog]')) {
    btn.addEventListener('click', () => {
      const dialog = btn.closest('dialog');
      if (dialog) dialog.close();
    });
  }

  for (const dialog of root.querySelectorAll('dialog')) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
  }

  const exportDialog = root.querySelector('#dlg-export');
  const customerInput = exportDialog.querySelector('#export-customer');
  const customerError = exportDialog.querySelector('#export-customer-error');
  const paintOut = exportDialog.querySelector('[data-field="export-paint"]');
  const specOut = exportDialog.querySelector('[data-field="export-spec"]');
  const exportButtons = exportDialog.querySelectorAll('[data-export-action]');

  const syncExport = () => {
    const value = customerInput.value;
    const valid = /^[0-9]{1,9}$/.test(value);
    if (valid) {
      customerInput.removeAttribute('aria-invalid');
      customerError.hidden = true;
      paintOut.textContent = `car_${value}.tga`;
      specOut.textContent = `car_spec_${value}.tga`;
      for (const btn of exportButtons) btn.disabled = false;
    } else {
      customerInput.setAttribute('aria-invalid', 'true');
      customerError.hidden = false;
      for (const btn of exportButtons) btn.disabled = true;
    }
  };

  customerInput.addEventListener('input', syncExport);
  syncExport();

  for (const btn of exportButtons) {
    btn.addEventListener('click', () => {
      handlers.onMessage('Exportación simulada: la maqueta no escribe archivos.');
      const dialog = btn.closest('dialog');
      if (dialog) dialog.close();
    });
  }

  const importDialog = root.querySelector('#dlg-import');
  const importFile = importDialog.querySelector('#import-file');
  const importName = importDialog.querySelector('[data-field="import-file-name"]');
  const importButton = importDialog.querySelector('[data-import-action]');

  importFile.addEventListener('change', () => {
    const file = importFile.files[0];
    if (file) {
      importName.textContent = file.name;
      importButton.disabled = false;
    } else {
      importName.textContent = 'Ningún archivo elegido';
      importButton.disabled = true;
    }
  });

  importButton.addEventListener('click', () => {
    handlers.onMessage('Importación simulada: la maqueta no lee archivos.');
    const dialog = importButton.closest('dialog');
    if (dialog) dialog.close();
  });

  const carDialog = root.querySelector('#dlg-car');
  const carAction = carDialog.querySelector('[data-car-action]');

  carAction.addEventListener('click', () => {
    const checked = carDialog.querySelector('input[name="car"]:checked');
    if (checked) {
      const car = MOCK_CARS.find((item) => item.key === checked.value);
      if (car) handlers.onCarChosen(car);
    }
    carDialog.close();
  });
}
