// Ayudantes de DOM. Todo se construye con createElement y textContent.
const SVG_NS = 'http://www.w3.org/2000/svg';
const SPRITE = '/assets/icons.svg';

// h('button', { class: 'btn', type: 'button', on: { click: fn } }, 'texto', otroNodo)
// Las claves especiales: class, text, on, data. El resto va con setAttribute.
// Para <input type="range"> pasa type, min, max y step ANTES de value.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') {
      el.className = value;
    } else if (key === 'text') {
      el.textContent = value;
    } else if (key === 'on') {
      for (const [type, fn] of Object.entries(value)) el.addEventListener(type, fn);
    } else if (key === 'data') {
      for (const [name, v] of Object.entries(value)) el.dataset[name] = String(v);
    } else if (key === 'value') {
      el.value = value;
    } else if (key === 'checked' || key === 'disabled' || key === 'hidden') {
      el[key] = true;
    } else {
      el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
  return el;
}

// Icono del sprite: <svg class="icon"><use href="/assets/icons.svg#i-nombre"></use></svg>
export function icon(name, extraClass = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', extraClass ? `icon ${extraClass}` : 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `${SPRITE}#i-${name}`);
  svg.append(use);
  return svg;
}

// Valor de una variable CSS de :root (por ejemplo token('--demo-paint-1')).
export function token(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

let uidCounter = 0;
export function uid(prefix) {
  uidCounter += 1;
  return `${prefix}-${uidCounter}`;
}

// Vuelve a pintar `container` con render() y devuelve el foco al elemento que lo tenía,
// identificado por su data-focus-key.
export function keepFocus(container, render) {
  const active = document.activeElement;
  const key = active && container.contains(active) ? active.dataset.focusKey : undefined;
  render();
  if (!key) return;
  for (const el of container.querySelectorAll('[data-focus-key]')) {
    if (el.dataset.focusKey === key) {
      el.focus();
      break;
    }
  }
}

export function setText(root, field, text) {
  const el = root.querySelector(`[data-field="${field}"]`);
  if (el) el.textContent = text;
}
