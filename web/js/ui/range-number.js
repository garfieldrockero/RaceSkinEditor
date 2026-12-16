// Deslizador (<input type="range">) y campo numérico sincronizados.
import { h, uid } from './dom.js';

function toNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value ?? '').trim();
  if (text === '') return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

export function rangeNumber({ label = '', min = 0, max = 100, step = 1, unit, onInput, onCommit } = {}) {
  const lower = Number(min);
  const upper = Number(max);
  const increment = Number(step);
  const rangeId = uid('range');
  const numberId = uid('number');
  const initial = lower;
  const range = h('input', {
    type: 'range',
    id: rangeId,
    min: lower,
    max: upper,
    step: increment,
    value: initial,
    'aria-label': `${label}, deslizador`,
  });
  const number = h('input', {
    type: 'number',
    id: numberId,
    class: 'input',
    min: lower,
    max: upper,
    step: increment,
    value: initial,
    inputmode: 'decimal',
    autocomplete: 'off',
  });
  const unitEl = unit ? h('span', { class: 'range-number-unit', text: unit }) : null;
  const element = h('div', { class: 'range-number' },
    h('label', { class: 'field-label', for: numberId, text: label }),
    h('div', { class: 'range-number-controls' },
      range,
      h('div', { class: 'range-number-entry' }, number, unitEl)));

  function syncValueText(value) {
    range.setAttribute('aria-valuetext', unit ? `${value} ${unit}` : String(value));
  }
  syncValueText(initial);

  function emit(value) {
    syncValueText(value);
    onInput?.(value);
  }

  function validNumber(text) {
    const value = toNumber(text);
    return value !== null && value >= lower && value <= upper ? value : null;
  }

  // set() no pisa el campo que tiene el foco si ya vale lo mismo (por ejemplo «05» al escribir).
  function setControl(control, value) {
    const current = toNumber(control.value);
    if (control === document.activeElement && current !== null && current === value) return;
    control.value = String(value);
  }

  range.addEventListener('input', () => {
    const value = toNumber(range.value);
    if (value === null) return;
    number.value = String(value);
    number.removeAttribute('aria-invalid');
    emit(value);
  });
  range.addEventListener('change', () => onCommit?.());

  number.addEventListener('input', () => {
    const value = validNumber(number.value);
    if (value === null) {
      if (number.value.trim() === '') number.removeAttribute('aria-invalid');
      else number.setAttribute('aria-invalid', 'true');
      return;
    }
    number.removeAttribute('aria-invalid');
    range.value = String(value);
    emit(value);
  });
  number.addEventListener('change', () => {
    if (validNumber(number.value) !== null) onCommit?.();
  });

  function set(value) {
    const wanted = toNumber(value);
    if (wanted === null) return;
    const clamped = Math.min(upper, Math.max(lower, wanted));
    setControl(range, clamped);
    setControl(number, clamped);
    number.removeAttribute('aria-invalid');
    syncValueText(clamped);
  }

  return { element, set };
}
