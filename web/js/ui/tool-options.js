// Opciones de la herramienta de pintura activa (pincel, borrador o cuentagotas) en el panel de
// propiedades.
import { h, uid } from './dom.js';
import { colorField } from './color-field.js';

const TITLES = { brush: 'Pincel', eraser: 'Borrador', eyedropper: 'Cuentagotas' };

// createToolOptions(el, { get() -> { color, size, hardness, opacity, mirror }, set(patch), hasMirror() })
//   -> { show(toolId), sync() }   (show con una herramienta sin opciones oculta el bloque)
export function createToolOptions(el, api) {
  let syncers = [];

  function row(label, control, extra) {
    control.id = uid('tool');
    return h('div', { class: extra ? 'prop-row' : 'prop-row prop-row-wide' },
      h('label', { for: control.id, text: label }), control, extra);
  }

  function range(label, key, min, max, unit) {
    const input = h('input', { type: 'range', min, max, step: 1, data: { option: key } });
    const output = h('span', { class: 'prop-value' });
    input.addEventListener('input', () => api.set({ [key]: Number(input.value) }));
    syncers.push((options) => {
      input.value = String(options[key]);
      output.textContent = `${options[key]} ${unit}`;
    });
    return row(label, input, output);
  }

  function color() {
    const field = colorField({ label: 'Color', onInput: (value) => api.set({ color: value }) });
    field.element.querySelector('input[type="color"]').dataset.option = 'color';
    syncers.push((options) => field.set(options.color));
    return field.element;
  }

  function mirror() {
    const input = h('input', { type: 'checkbox', data: { option: 'mirror' } });
    input.addEventListener('change', () => api.set({ mirror: input.checked }));
    syncers.push((options) => {
      input.checked = options.mirror && api.hasMirror();
      input.disabled = !api.hasMirror();
    });
    return h('label', { class: 'prop-check' }, input, h('span', { text: 'Pintar con simetría' }));
  }

  function sync() {
    const options = api.get();
    for (const fn of syncers) fn(options);
  }

  function show(toolId) {
    syncers = [];
    el.hidden = !Object.hasOwn(TITLES, toolId);
    if (el.hidden) {
      el.replaceChildren();
      return;
    }
    const controls = toolId === 'eyedropper'
      ? [color(), h('p', { class: 'prop-empty', text: 'Haz clic en la plantilla o en el coche para tomar un color.' })]
      : [
        range('Tamaño', 'size', 1, 512, 'px'),
        range('Dureza', 'hardness', 0, 100, '%'),
        range('Opacidad', 'opacity', 1, 100, '%'),
        toolId === 'brush' ? color() : null,
        mirror(),
      ];
    el.replaceChildren(h('fieldset', { class: 'prop-group' },
      h('legend', { class: 'prop-legend', text: TITLES[toolId] }), ...controls.filter(Boolean)));
    sync();
  }

  return { show, sync };
}
