// Panel de propiedades. Se construye una vez por capa y después solo se sincronizan los valores,
// para no destruir un control mientras se arrastra.
import { h, icon, uid } from './dom.js';
import { colorField } from './color-field.js';
import { rangeNumber } from './range-number.js';
import { attachTooltip } from './tooltips.js';
import { TOOLTIPS } from './help-texts.js';
import { isLocked, setLocked, onChange, scaleWithAspect } from './aspect-lock.js';
import { FLIP_TYPES, STICKER_DEFAULTS, normalizeMirrorMode, normalizeTint } from '../editor/layers.js';

const BOXED_TYPES = new Set(['rect', 'ellipse', 'text', 'image']);
const MIRROR_MODE_OPTIONS = [['legible', 'Legible'], ['espejo', 'Espejo']];

export const BLEND_OPTIONS = [
  ['source-over', 'Normal'], ['multiply', 'Multiplicar'], ['screen', 'Trama'], ['overlay', 'Superponer'],
  ['soft-light', 'Luz suave'], ['hard-light', 'Luz fuerte'], ['darken', 'Oscurecer'], ['lighten', 'Aclarar'],
  ['color-dodge', 'Sobreexponer'], ['color-burn', 'Subexponer'], ['difference', 'Diferencia'],
  ['exclusion', 'Exclusión'], ['hue', 'Tono'], ['saturation', 'Saturación'], ['color', 'Color'],
  ['luminosity', 'Luminosidad'],
];

const ALIGN_OPTIONS = [['left', 'Izquierda'], ['center', 'Centro'], ['right', 'Derecha']];
const WEIGHT_OPTIONS = [[400, 'Normal'], [700, 'Negrita'], [900, 'Extra negrita']];

// Cambia cuando hay que reconstruir el panel.
function signatureOf(layer) {
  if (!layer) return 'none';
  const p = layer.props;
  return [
    layer.id, layer.type, layer.locked, layer.mirror === true ? 'mirror' : '',
    typeof p.asset === 'string' ? `asset:${p.asset}` : '',
    p.stops?.length ?? '', p.colors?.length ?? '',
  ].join('|');
}

// createPropsPanel(body, { getLayer(), patch(id, patch, gesture), fonts: [id], getPatterns(): [n],
//     position: { place(layer), center(layer, 'x'|'y') },
//     finish?: { options: [{ id, label, color }], isPaint(id), of(id), apply(layer, id) } })
//   -> { update(layer) }
export function createPropsPanel(body, api) {
  let signature = null;
  let syncers = [];
  let gestureCount = 0;
  let moreOpen = false; // se recuerda al cambiar de capa
  let aspectButton = null;
  let flipControls = null;
  let mirrorModeControls = null;
  let tintControlsState = null;

  // Conecta un control: cada 'input' cambia el documento y los de un mismo gesto se deshacen juntos.
  function bind(control, read, parse, toPatch) {
    let gesture = null;
    let gestureBase = null;
    control.addEventListener('input', () => {
      const layer = api.getLayer();
      const value = parse(control);
      if (!layer || value === null) return;
      if (gesture === null) {
        gestureCount += 1;
        gesture = `props-${gestureCount}`;
        gestureBase = layer;
      }
      api.patch(layer.id, toPatch(value, layer, gestureBase), gesture);
    });
    const end = () => {
      gesture = null;
      gestureBase = null;
    };
    control.addEventListener('change', end);
    control.addEventListener('blur', end);
    syncers.push((layer) => {
      const value = String(read(layer));
      if (control.value !== value && !(control === document.activeElement && String(parse(control)) === value)) {
        control.value = value;
      }
    });
  }

  function row(label, control, extra) {
    control.id = uid('prop');
    return h('div', { class: extra ? 'prop-row' : 'prop-row prop-row-wide' },
      h('label', { for: control.id, text: label }), control, extra);
  }

  const parseNumber = (min, max) => (control) => {
    if (control.value.trim() === '') return null;
    const value = Number(control.value);
    return Number.isFinite(value) && value >= min && value <= max ? value : null;
  };
  const parseText = (control) => control.value;
  const propPatch = (key) => (value) => ({ props: { [key]: value } });

  function numberField(label, key, { min = -100000, max = 100000, fallback = 0, proportional = false } = {}) {
    const input = h('input', { type: 'number', class: 'input', min, max, step: 'any' });
    bind(input, (layer) => Math.round(layer.props[key] ?? fallback), parseNumber(min, max),
      (value, layer, base) => ({
        props: proportional && isLocked()
          ? scaleWithAspect((base ?? layer).props, key, value)
          : { [key]: value },
      }));
    return row(label, input);
  }

  function pair(...fields) {
    return h('div', { class: 'prop-pair' }, ...fields);
  }

  function refreshAspectButton(locked = isLocked()) {
    if (!aspectButton) return;
    aspectButton.setAttribute('aria-pressed', String(locked));
    const use = aspectButton.querySelector('use');
    if (use) use.setAttribute('href', `assets/icons.svg#i-${locked ? 'lock' : 'unlock'}`);
  }

  function ensureAspectButton() {
    if (!aspectButton) {
      aspectButton = h('button', {
        type: 'button',
        class: 'btn btn-icon btn-ghost prop-aspect-btn',
        'aria-label': 'Mantener proporción',
        'aria-pressed': String(isLocked()),
        on: { click: () => setLocked(!isLocked()) },
      }, icon(isLocked() ? 'lock' : 'unlock'));
      attachTooltip(aspectButton, TOOLTIPS.aspectLock, { sides: ['left', 'top'] });
      onChange((locked) => refreshAspectButton(locked));
    }
    refreshAspectButton();
    return aspectButton;
  }

  // Ancho y alto con el botón de proporción entre los dos campos.
  function sizePair() {
    return h('div', { class: 'prop-pair prop-pair-size' },
      numberField('Ancho', 'w', { min: 0, proportional: true }),
      h('div', { class: 'prop-aspect' }, ensureAspectButton()),
      numberField('Alto', 'h', { min: 0, proportional: true }));
  }

  function rangeField(label, { min, max, unit, read, toPatch }) {
    let gesture = null;
    const end = () => {
      gesture = null;
    };
    const field = rangeNumber({
      label, min, max, unit,
      onInput: (value) => {
        const layer = api.getLayer();
        if (!layer) return;
        if (gesture === null) {
          gestureCount += 1;
          gesture = `props-${gestureCount}`;
        }
        api.patch(layer.id, toPatch(value, layer), gesture);
      },
      onCommit: end,
    });
    field.element.addEventListener('focusout', end);
    syncers.push((layer) => field.set(Math.round(read(layer))));
    return field.element;
  }

  function ensureFlipControls() {
    if (flipControls) return flipControls;
    const button = (key, iconName, info) => {
      const control = h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-icon',
        'aria-label': info.title,
        'aria-pressed': 'false',
        on: {
          click: () => {
            const layer = api.getLayer();
            if (!layer) return;
            api.patch(layer.id, { props: { [key]: !(layer.props[key] === true) } });
          },
        },
      }, icon(iconName));
      attachTooltip(control, info, { sides: ['left', 'top'] });
      return { key, control };
    };
    const buttons = [
      button('flipX', 'flip-h', TOOLTIPS.flipX),
      button('flipY', 'flip-v', TOOLTIPS.flipY),
    ];
    const row = h('div', { class: 'prop-actions', role: 'group', 'aria-label': 'Voltear' },
      ...buttons.map((entry) => entry.control));
    flipControls = { row, buttons };
    return flipControls;
  }

  function flipRow() {
    const { row, buttons } = ensureFlipControls();
    for (const { key, control } of buttons) {
      syncers.push((layer) => control.setAttribute('aria-pressed', String(layer.props[key] === true)));
    }
    return row;
  }

  function ensureMirrorModeControls() {
    if (mirrorModeControls) return mirrorModeControls;
    const select = h('select', { class: 'select' },
      ...MIRROR_MODE_OPTIONS.map(([value, text]) => h('option', { value, text })));
    let gesture = null;
    select.addEventListener('input', () => {
      const layer = api.getLayer();
      if (!layer) return;
      if (gesture === null) {
        gestureCount += 1;
        gesture = `props-${gestureCount}`;
      }
      api.patch(layer.id, { mirrorMode: normalizeMirrorMode(select.value) }, gesture);
    });
    const end = () => {
      gesture = null;
    };
    select.addEventListener('change', end);
    select.addEventListener('blur', end);
    attachTooltip(select, TOOLTIPS.mirrorMode, { sides: ['left', 'top'] });
    mirrorModeControls = { select };
    return mirrorModeControls;
  }

  function mirrorModeRow() {
    const { select } = ensureMirrorModeControls();
    syncers.push((layer) => {
      const value = normalizeMirrorMode(layer.mirrorMode);
      if (select.value !== value) select.value = value;
    });
    return row('Copia', select);
  }

  function positionRow(layer) {
    const button = (iconName, text, label, onClick) => h('button', {
      type: 'button',
      class: 'btn',
      'aria-label': label,
      on: {
        click: () => {
          const layer = api.getLayer();
          if (layer) onClick(layer);
        },
      },
    }, iconName ? icon(iconName) : null, h('span', { text }));
    return h('div', { class: 'prop-position', role: 'group', 'aria-label': 'Posición' },
      button(null, 'Colocar con un clic', 'Colocar con un clic', (layer) => api.position.place(layer)),
      layer.type === 'text' || layer.type === 'image'
        ? button('flip', 'Girar 180°', 'Girar 180°', (current) => api.flip(current))
        : null,
      button('center-h', 'Centrar horizontal', 'Centrar horizontal', (layer) => api.position.center(layer, 'x')),
      button('center-v', 'Centrar vertical', 'Centrar vertical', (layer) => api.position.center(layer, 'y')));
  }

  const propRange = (label, key, min, max, unit) =>
    rangeField(label, { min, max, unit, read: (l) => l.props[key] ?? 0, toPatch: propPatch(key) });

  function selectField(label, options, read, parse, toPatch) {
    const select = h('select', { class: 'select' },
      ...options.map(([value, text]) => h('option', { value: String(value), text })));
    bind(select, read, parse, toPatch);
    return row(label, select);
  }

  // Cada opción lleva su familia en data-font para que el CSS la muestre con su propia tipografía.
  function fontField() {
    const select = h('select', { class: 'select select-font' },
      ...api.fonts.map((id) => h('option', { value: id, text: id, 'data-font': id })));
    bind(select, (l) => l.props.font, parseText, propPatch('font'));
    return row('Fuente', select);
  }

  // El campo de color no tiene alfa: el sufijo «aa» del color guardado se conserva.
  function colorRow(label, read, toPatch) {
    let gesture = null;
    const end = () => {
      gesture = null;
    };
    const field = colorField({
      label,
      onInput: (color) => {
        const layer = api.getLayer();
        if (!layer) return;
        if (gesture === null) {
          gestureCount += 1;
          gesture = `props-${gestureCount}`;
        }
        api.patch(layer.id, toPatch(color + read(layer).slice(7), layer), gesture);
      },
      onCommit: end,
    });
    field.element.addEventListener('focusout', end);
    syncers.push((layer) => field.set(read(layer).slice(0, 7)));
    return field.element;
  }

  // Casilla «Cambiar color» y, al marcarla, selector de color para el tinte de una capa de imagen.
  function ensureTintControls() {
    if (tintControlsState) return tintControlsState;
    let gesture = null;
    const end = () => {
      gesture = null;
    };
    const check = h('input', { type: 'checkbox', id: uid('prop') });
    attachTooltip(check, TOOLTIPS.tint, { sides: ['left', 'top'] });
    const label = h('label', { class: 'prop-check', for: check.id },
      check, h('span', { text: 'Cambiar color' }));
    const field = colorField({
      label: 'Color',
      value: '#ffffff',
      onInput: (color) => {
        const layer = api.getLayer();
        if (!layer) return;
        if (gesture === null) {
          gestureCount += 1;
          gesture = `props-${gestureCount}`;
        }
        const current = normalizeTint(layer.props.tint);
        const suffix = current === null ? '' : current.slice(7);
        api.patch(layer.id, { props: { tint: color + suffix } }, gesture);
      },
      onCommit: end,
    });
    field.element.addEventListener('focusout', end);
    field.element.hidden = true;
    check.addEventListener('change', () => {
      const layer = api.getLayer();
      if (!layer) return;
      const current = normalizeTint(layer.props.tint);
      api.patch(layer.id, {
        props: { tint: check.checked ? (current ?? '#ffffff').slice(0, 7) : null },
      });
    });
    const sync = (layer) => {
      const tint = normalizeTint(layer.props.tint);
      const active = tint !== null;
      check.checked = active;
      field.element.hidden = !active;
      if (active) field.set(tint.slice(0, 7));
    };
    tintControlsState = { label, field, sync };
    return tintControlsState;
  }

  function tintControls() {
    const { label, field, sync } = ensureTintControls();
    syncers.push(sync);
    return [label, field.element];
  }

  const isEffectOn = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

  function stickerPatch(layer, key, changes) {
    const current = layer.props[key];
    if (!isEffectOn(current)) return { props: {} };
    return { props: { [key]: { ...current, ...changes } } };
  }

  function stickerColorRow(label, key, fallback) {
    return colorRow(label,
      (layer) => {
        const effect = layer.props[key];
        return typeof effect?.color === 'string' ? effect.color : fallback;
      },
      (value, layer) => stickerPatch(layer, key, { color: value }));
  }

  // `factor` convierte entre lo que se ve (0..100 %) y lo que se guarda (0..1).
  function stickerRange(label, key, field, { min, max, unit, fallback, factor = 1 }) {
    return rangeField(label, {
      min, max, unit,
      read: (layer) => {
        const value = layer.props[key]?.[field];
        const actual = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
        return actual * factor;
      },
      toPatch: (value, layer) => stickerPatch(layer, key, { [field]: value / factor }),
    });
  }

  function stickerCheck(label, key, tip) {
    const id = uid('prop');
    const check = h('input', { type: 'checkbox', id });
    attachTooltip(check, tip, { sides: ['left', 'top'] });
    const element = h('label', { class: 'prop-check', for: id }, check, h('span', { text: label }));
    check.addEventListener('change', () => {
      const layer = api.getLayer();
      if (!layer) return;
      const value = check.checked ? { ...STICKER_DEFAULTS[key] } : null;
      api.patch(layer.id, { props: { [key]: value } });
    });
    return { check, element };
  }

  function stickerGroup() {
    const effectBlock = (key, label, tip, fields) => {
      const { check, element } = stickerCheck(label, key, tip);
      const box = h('div', { class: 'prop-group' }, ...fields());
      box.hidden = true;
      box.style.display = 'none';
      syncers.push((layer) => {
        const active = isEffectOn(layer.props[key]);
        check.checked = active;
        box.hidden = !active;
        box.style.display = active ? '' : 'none';
      });
      return [element, box];
    };
    return h('fieldset', { class: 'prop-group' },
      h('legend', { class: 'prop-legend', text: 'Estilo pegatina' }),
      ...effectBlock('plate', 'Placa de fondo', TOOLTIPS.stickerPlate, () => [
        stickerColorRow('Color', 'plate', '#ffffff'),
        stickerRange('Relleno', 'plate', 'padding', { min: 0, max: 400, unit: 'px', fallback: 24 }),
        stickerRange('Esquinas', 'plate', 'radius', { min: 0, max: 400, unit: 'px', fallback: 16 }),
      ]),
      ...effectBlock('outline', 'Contorno', TOOLTIPS.stickerOutline, () => [
        stickerColorRow('Color', 'outline', '#000000'),
        stickerRange('Grosor', 'outline', 'width', { min: 1, max: 100, unit: 'px', fallback: 6 }),
      ]),
      ...effectBlock('cutBorder', 'Borde recortado', TOOLTIPS.stickerCutBorder, () => [
        stickerColorRow('Color', 'cutBorder', '#ffffff'),
        stickerRange('Grosor', 'cutBorder', 'width', { min: 1, max: 200, unit: 'px', fallback: 18 }),
      ]),
      ...effectBlock('shadow', 'Sombra', TOOLTIPS.stickerShadow, () => [
        stickerColorRow('Color', 'shadow', '#000000'),
        stickerRange('Desenfoque', 'shadow', 'blur', { min: 0, max: 100, unit: 'px', fallback: 12 }),
        stickerRange('Desplazado X', 'shadow', 'dx', { min: -200, max: 200, unit: 'px', fallback: 6 }),
        stickerRange('Desplazado Y', 'shadow', 'dy', { min: -200, max: 200, unit: 'px', fallback: 6 }),
        stickerRange('Opacidad', 'shadow', 'opacity', { min: 0, max: 100, unit: '%', fallback: 0.5, factor: 100 }),
      ]));
  }

  function listButton(iconName, label, disabled, onClick) {
    return h('button', {
      type: 'button',
      class: 'btn btn-ghost btn-icon',
      'aria-label': label,
      title: label,
      disabled,
      on: {
        click: () => {
          const layer = api.getLayer();
          if (layer) onClick(layer);
        },
      },
    }, icon(iconName));
  }

  function withItem(list, index, item) {
    const next = list.slice();
    next[index] = item;
    return next;
  }

  function stripeColors(layer) {
    const count = layer.props.colors.length;
    const rows = layer.props.colors.map((_, i) => colorRow(`Color ${i + 1}`,
      (l) => l.props.colors[i],
      (value, l) => ({ props: { colors: withItem(l.props.colors, i, value) } })));
    return [...rows, h('div', { class: 'prop-actions' },
      listButton('plus', 'Añadir un color de franja', count >= 4, (l) =>
        api.patch(l.id, { props: { colors: [...l.props.colors, l.props.colors.at(-1)] } })),
      listButton('minus', 'Quitar el último color', count <= 1, (l) =>
        api.patch(l.id, { props: { colors: l.props.colors.slice(0, -1) } })))];
  }

  function gradientStops(layer) {
    const count = layer.props.stops.length;
    const setStop = (l, i, change) => ({ props: { stops: withItem(l.props.stops, i, { ...l.props.stops[i], ...change }) } });
    const rows = layer.props.stops.map((_, i) => {
      const color = colorRow(`Color de la parada ${i + 1}`,
        (l) => l.props.stops[i].color, (value, l) => setStop(l, i, { color: value }));
      const offset = h('input', { type: 'number', class: 'input', min: 0, max: 100, step: 1 });
      offset.setAttribute('aria-label', `Posición de la parada ${i + 1}, en %`);
      bind(offset, (l) => Math.round(l.props.stops[i].offset * 100), parseNumber(0, 100),
        (value, l) => setStop(l, i, { offset: value / 100 }));
      return h('div', { class: 'prop-stop' },
        color, offset, h('span', { class: 'prop-value', text: '%' }),
        listButton('trash', `Quitar la parada ${i + 1}`, count <= 2, (l) =>
          api.patch(l.id, { props: { stops: l.props.stops.filter((__, j) => j !== i) } })));
    });
    return [...rows, h('div', { class: 'prop-actions' },
      listButton('plus', 'Añadir una parada', count >= 8, (l) =>
        api.patch(l.id, { props: { stops: [...l.props.stops, { ...l.props.stops.at(-1) }] } })))];
  }

  const oneColor = () => colorRow('Color', (l) => l.props.color, (value) => ({ props: { color: value } }));
  const rotation = () => propRange('Giro', 'rotation', -180, 180, '°');

  const builders = new Map([
    ['fill', () => [oneColor()]],
    ['rect', () => [
      oneColor(),
      pair(numberField('X', 'x'), numberField('Y', 'y')),
      sizePair(),
      rotation(),
      propRange('Esquinas', 'radius', 0, 512, 'px'),
    ]],
    ['ellipse', () => [
      oneColor(),
      pair(numberField('Centro X', 'cx'), numberField('Centro Y', 'cy')),
      pair(numberField('Radio X', 'rx', { min: 0 }), numberField('Radio Y', 'ry', { min: 0 })),
      rotation(),
    ]],
    ['stripes', (layer) => [
      propRange('Ángulo', 'angle', -180, 180, '°'),
      propRange('Grosor', 'width', 1, 512, 'px'),
      propRange('Hueco', 'gap', 0, 1024, 'px'),
      propRange('Posición', 'offset', 0, 2048, 'px'),
      ...stripeColors(layer),
    ]],
    ['gradient', (layer) => [
      pair(numberField('Inicio X', 'x0'), numberField('Inicio Y', 'y0')),
      pair(numberField('Fin X', 'x1'), numberField('Fin Y', 'y1')),
      ...gradientStops(layer),
    ]],
    ['text', () => {
      const text = h('input', { type: 'text', class: 'input', maxlength: 200, autocomplete: 'off' });
      bind(text, (l) => l.props.text, parseText, propPatch('text'));
      return [
        row('Texto', text),
        fontField(),
        selectField('Grosor', WEIGHT_OPTIONS, (l) => l.props.weight, (c) => Number(c.value), propPatch('weight')),
        selectField('Alineación', ALIGN_OPTIONS, (l) => l.props.align, parseText, propPatch('align')),
        propRange('Tamaño', 'size', 8, 1024, 'px'),
        oneColor(),
        pair(numberField('X', 'x'), numberField('Y', 'y')),
        rotation(),
        stickerGroup(),
      ];
    }],
    ['image', () => [
      pair(numberField('X', 'x'), numberField('Y', 'y')),
      sizePair(),
      rotation(),
      ...tintControls(),
    ]],
    ['pattern', (layer) => [
      typeof layer.props.asset === 'string'
        ? h('div', { class: 'prop-row prop-row-wide' },
          h('label', { text: 'Diseño' }), h('span', { class: 'prop-value', text: 'Propio' }))
        : selectField('Diseño', api.getPatterns().map((n, i) => [n, `Diseño ${i + 1}`]),
          (l) => l.props.index, (c) => Number(c.value),
          (index, l) => ({ name: api.patternName(l, index), props: { index, asset: null } })),
      ...[0, 1, 2].map((i) => colorRow(`Color ${i + 1}`,
        (l) => l.props.colors[i],
        (value, l) => ({ props: { colors: withItem(l.props.colors, i, value) } }))),
    ]],
  ]);

  // Copia de la capa en el mapa de acabado. Pulsar el acabado marcado lo vuelve a copiar.
  function finishGroup(layer) {
    const options = [{ id: 'none', label: 'Ninguno' }, ...api.finish.options];
    const buttons = options.map((option) => {
      const swatch = h('span', { class: 'finish-swatch', 'aria-hidden': 'true', data: { swatch: option.id } });
      return h('button', {
        type: 'button',
        class: 'btn finish-btn',
        'aria-label': `Acabado de esta capa: ${option.label}`,
        'aria-pressed': 'false',
        data: { finish: option.id },
        on: {
          click: () => {
            const current = api.getLayer();
            if (current) api.finish.apply(current, option.id);
          },
        },
      }, swatch, h('span', { class: 'finish-label', text: option.label }));
    });
    syncers.push((current) => {
      const active = api.finish.of(current.id);
      for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.finish === active));
    });
    const hint = uid('prop');
    return h('fieldset', { class: 'prop-group', 'aria-describedby': hint },
      h('legend', { class: 'prop-legend', text: 'Acabado de esta capa' }),
      h('div', { class: 'finish-list' }, ...buttons),
      h('p', {
        class: 'hint', id: hint,
        text: 'Cambia los reflejos, no el color. Es una copia: si mueves la capa, vuelve a aplicarlo.',
      }));
  }

  function build(layer) {
    syncers = [];
    if (!layer) {
      const text = api.getTarget?.() === 'spec'
        ? 'Sin capa elegida, el acabado va a todo el coche. Para una sola capa, elígela en la lista.'
        : 'Haz clic en una capa de la lista o de la plantilla para cambiarla.';
      body.replaceChildren(h('p', { class: 'prop-empty', text }));
      return;
    }
    const name = h('input', { type: 'text', class: 'input', maxlength: 200, autocomplete: 'off' });
    bind(name, (l) => l.name, parseText, (value) => ({ name: value }));
    const general = h('fieldset', { class: 'prop-group', disabled: layer.locked },
      h('legend', { class: 'prop-legend', text: 'Capa' }),
      row('Nombre', name),
      rangeField('Opacidad', {
        min: 0, max: 100, unit: '%', read: (l) => l.opacity * 100, toPatch: (value) => ({ opacity: value / 100 }),
      }),
      layer.mirror ? mirrorModeRow() : null,
      h('details', { class: 'prop-more', open: moreOpen },
        h('summary', {}, icon('chevron-down'), h('span', { text: 'Más opciones' })),
        h('div', { class: 'prop-more-body' },
          selectField('Fusión', BLEND_OPTIONS, (l) => l.blend, parseText, (value) => ({ blend: value })))));
    general.querySelector('details').addEventListener('toggle', (event) => {
      moreOpen = event.target.open;
    });

    const content = builders.get(layer.type)?.(layer) ?? [];
    if (FLIP_TYPES.has(layer.type)) content.push(flipRow());
    if (BOXED_TYPES.has(layer.type)) content.push(positionRow(layer));
    const groups = [
      layer.locked ? h('p', { class: 'prop-empty', text: 'Capa bloqueada. Desbloquéala para editarla.' }) : null,
      content.length
        ? h('fieldset', { class: 'prop-group', disabled: layer.locked },
          h('legend', { class: 'prop-legend', text: 'Contenido' }), ...content)
        : null,
      api.finish?.isPaint(layer.id) ? finishGroup(layer) : null,
      general,
    ];
    body.replaceChildren(...groups.filter(Boolean));
  }

  function update(layer) {
    const next = `${api.getTarget?.() ?? 'paint'}|${signatureOf(layer)}`;
    if (next !== signature) {
      signature = next;
      // Los botones de añadir y quitar reconstruyen el panel: se devuelve el foco al que ocupe su sitio.
      const focusables = () => [...body.querySelectorAll('button, input, select')];
      const at = focusables().indexOf(document.activeElement);
      const label = at >= 0 ? document.activeElement.getAttribute('aria-label') : null;
      build(layer);
      if (at >= 0) {
        const after = focusables();
        const same = after.find((el) => !el.disabled && label !== null && el.getAttribute('aria-label') === label);
        (same ?? after[at])?.focus();
      }
    }
    if (layer) for (const sync of syncers) sync(layer);
  }

  // reset() fuerza la reconstrucción (por ejemplo, al cambiar de coche).
  return { update, reset: () => { signature = null; } };
}
