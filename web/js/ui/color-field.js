// Campo de color: muestra nativa (<input type="color">) y campo hexadecimal sincronizados.
import { h, uid } from './dom.js';

const HEX_RE = /^#?([0-9a-fA-F]{6})$/;

function normalize(value) {
  if (typeof value !== 'string') return null;
  const match = HEX_RE.exec(value.trim());
  return match ? `#${match[1].toLowerCase()}` : null;
}

export function colorField({ label = '', value, onInput, onCommit } = {}) {
  const id = uid('color');
  const initial = normalize(value) ?? '#000000';
  const color = h('input', { type: 'color', id, value: initial });
  const text = h('input', {
    type: 'text',
    class: 'input',
    maxlength: 7,
    'aria-label': `${label}, en hexadecimal`,
    autocomplete: 'off',
    spellcheck: 'false',
    value: initial,
  });

  const element = h('div', { class: 'color-field' },
    h('label', { class: 'field-label', for: id, text: label }),
    h('div', { class: 'color-field-controls' }, color, text));

  color.addEventListener('input', () => {
    const next = normalize(color.value);
    if (!next) return;
    text.value = next;
    text.removeAttribute('aria-invalid');
    onInput?.(next);
  });
  color.addEventListener('change', () => onCommit?.());

  text.addEventListener('input', () => {
    const next = normalize(text.value);
    if (!next) {
      text.setAttribute('aria-invalid', 'true');
      return;
    }
    if (text.value !== next) text.value = next;
    text.removeAttribute('aria-invalid');
    color.value = next;
    onInput?.(next);
  });
  text.addEventListener('change', () => {
    if (normalize(text.value)) onCommit?.();
  });

  function set(nextValue) {
    const next = normalize(nextValue);
    if (!next) return;
    color.value = next;
    text.value = next;
    text.removeAttribute('aria-invalid');
  }

  return { element, set };
}
