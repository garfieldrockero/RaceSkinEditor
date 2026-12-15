import { h, token, uid } from './dom.js';
import { BLEND_OPTIONS } from './mock.js';

function rangeRow(label, min, max, value, unit, onInput) {
  const id = uid('prop');
  const output = h('span', { class: 'prop-value', text: `${value} ${unit}` });
  const input = h('input', {
    id,
    type: 'range',
    min,
    max,
    step: 1,
    value,
    on: {
      input: () => {
        const current = Number(input.value);
        output.textContent = `${current} ${unit}`;
        onInput(current);
      },
    },
  });
  return h('div', { class: 'prop-row' },
    h('label', { for: id, text: label }),
    input,
    output);
}

function wideRow(label, control) {
  const id = control.id || uid('prop');
  control.id = id;
  return h('div', { class: 'prop-row prop-row-wide' },
    h('label', { for: id, text: label }),
    control);
}

export function renderProps(body, model, handlers) {
  const groups = [];
  const layer = model.layer;

  if (layer) {
    const nameInput = h('input', {
      type: 'text',
      class: 'input',
      maxlength: 60,
      autocomplete: 'off',
      value: layer.name,
      on: { change: () => handlers.onLayerName(layer.id, nameInput.value) },
    });
    const rows = [wideRow('Nombre', nameInput)];
    rows.push(rangeRow('Opacidad', 0, 100, layer.opacity, '%', value => handlers.onLayerOpacity(layer.id, value)));

    const blendOptions = BLEND_OPTIONS.map(([value, label]) => h('option', {
      value,
      text: label,
      selected: value === layer.blend ? true : undefined,
    }));
    const blend = h('select', {
      class: 'select',
      on: { change: () => handlers.onLayerBlend(layer.id, blend.value) },
    }, ...blendOptions);
    blend.value = layer.blend;
    rows.push(wideRow('Fusión', blend));

    if (layer.colorToken) {
      const color = h('input', { type: 'color', value: token(layer.colorToken) });
      rows.push(wideRow('Color', color));
    }
    groups.push(h('section', { class: 'prop-group' }, h('h3', { text: 'Capa' }), ...rows));
  }

  const tool = model.tool;
  if (tool) {
    let rows;
    if (tool.id === 'brush' || tool.id === 'eraser') {
      rows = [
        rangeRow('Tamaño', 1, 400, 48, 'px', () => {}),
        rangeRow('Dureza', 0, 100, 80, '%', () => {}),
      ];
    } else if (tool.id === 'rect' || tool.id === 'ellipse') {
      rows = [rangeRow('Contorno', 0, 64, 0, 'px', () => {})];
    } else if (tool.id === 'text') {
      const font = h('select', { class: 'select' },
        h('option', { value: 'sans', text: 'Sans' }),
        h('option', { value: 'serif', text: 'Serif' }),
        h('option', { value: 'mono', text: 'Monoespaciada' }));
      rows = [
        wideRow('Fuente', font),
        rangeRow('Tamaño', 8, 400, 120, 'px', () => {}),
      ];
    } else if (tool.id === 'gradient') {
      const type = h('select', { class: 'select' },
        h('option', { value: 'linear', text: 'Lineal' }),
        h('option', { value: 'radial', text: 'Radial' }));
      rows = [wideRow('Tipo', type)];
    } else {
      rows = [h('p', { class: 'prop-empty', text: 'Esta herramienta no tiene opciones.' })];
    }
    groups.push(h('section', { class: 'prop-group' }, h('h3', { text: tool.label }), ...rows));
  }

  if (model.symmetry) {
    const radioRow = (value, label) => h('label', { class: 'check' },
      h('input', {
        type: 'radio',
        name: 'symmetry-dir',
        value,
        checked: model.symmetryDir === value ? true : undefined,
        on: { change: () => handlers.onSymmetryDir(value) },
      }),
      label);
    groups.push(h('section', { class: 'prop-group' },
      h('h3', { text: 'Simetría' }),
      h('div', { class: 'prop-radios', role: 'radiogroup', 'aria-label': 'Sentido de la simetría' },
        radioRow('lr', 'Izquierda a derecha'),
        radioRow('rl', 'Derecha a izquierda'))));
  }

  body.replaceChildren(...groups);
}
