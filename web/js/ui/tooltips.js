// Tooltips de los botones y «?» que se pulsan. Los dos son popovers colocados con placeBox.
import { h, icon, uid } from './dom.js';
import { placeBox } from './place.js';

const CLOSE_DELAY = 100; // ms para llevar el puntero del botón al tooltip
const ARIA_KEYS = { Ctrl: 'Control', Mayús: 'Shift', Supr: 'Delete' };

const isOpen = (element) => element.matches(':popover-open');

let lastWasKeyboard = false;
document.addEventListener('keydown', () => { lastWasKeyboard = true; }, true);
document.addEventListener('pointerdown', () => { lastWasKeyboard = false; }, true);

function position(element, anchor, sides) {
  // Se mide desde la esquina: cerca de un borde la caja encogería.
  element.style.setProperty('left', '0px');
  element.style.setProperty('top', '0px');
  const { x, y } = placeBox(anchor.getBoundingClientRect(),
    { width: element.offsetWidth, height: element.offsetHeight },
    { width: window.innerWidth, height: window.innerHeight }, { sides });
  element.style.setProperty('left', `${Math.round(x)}px`);
  element.style.setProperty('top', `${Math.round(y)}px`);
}

/** attachTooltip(button, { title, key, text }, { sides, delay }) -> { element, update(info), hide() } */
export function attachTooltip(button, info, { sides = ['bottom', 'top'], delay = 400 } = {}) {
  const element = h('div', { class: 'tooltip', popover: 'hint', role: 'tooltip', id: uid('tip') });
  const textId = uid('tip-text');
  let timer = 0;

  function update({ title, key, text }) {
    element.replaceChildren(...[
      h('span', { class: 'tooltip-title', text: title }),
      key ? h('kbd', { class: 'tooltip-key', text: key }) : null,
      text ? h('span', { class: 'tooltip-text', id: textId, text }) : null,
    ].filter(Boolean));
    // Solo se describe con el texto: el título repetiría el nombre del botón.
    if (text) button.setAttribute('aria-describedby', textId);
    else button.removeAttribute('aria-describedby');
    if (key) {
      button.setAttribute('aria-keyshortcuts', key.split('+').map((part) => ARIA_KEYS[part] ?? part).join('+'));
    }
  }

  function show() {
    clearTimeout(timer);
    if (!button.isConnected) return;
    if (!isOpen(element)) element.showPopover();
    position(element, button, sides);
  }

  function hide() {
    clearTimeout(timer);
    if (isOpen(element)) element.hidePopover();
  }

  function hideSoon() {
    clearTimeout(timer);
    timer = setTimeout(hide, CLOSE_DELAY);
  }

  button.removeAttribute('title');
  update(info);
  document.body.append(element);

  button.addEventListener('pointerenter', (event) => {
    if (event.pointerType !== 'mouse') return;
    clearTimeout(timer);
    timer = setTimeout(show, delay);
  });
  button.addEventListener('pointerleave', hideSoon);
  element.addEventListener('pointerenter', () => clearTimeout(timer));
  element.addEventListener('pointerleave', hideSoon);
  button.addEventListener('focus', () => {
    if (lastWasKeyboard && button.matches(':focus-visible')) show();
  });
  button.addEventListener('blur', hideSoon);
  button.addEventListener('click', hide);
  button.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hide();
  });

  return { element, update, hide };
}

/** createHelpTip({ label, title, lines }) -> { button, panel }. El panel va justo después del botón. */
export function createHelpTip({ label, title, lines }) {
  const panel = h('div', { class: 'help-tip', popover: 'auto', role: 'note', id: uid('help') },
    h('h3', { text: title }), ...lines.map((line) => h('p', { text: line })));
  const button = h('button', {
    type: 'button', class: 'btn btn-ghost btn-icon', 'aria-label': label, popovertarget: panel.id,
  }, icon('help'));
  panel.addEventListener('toggle', (event) => {
    if (event.newState === 'open') position(panel, button, ['bottom', 'left', 'top']);
  });
  return { button, panel };
}
