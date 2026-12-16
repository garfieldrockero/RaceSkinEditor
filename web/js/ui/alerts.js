// Avisos persistentes sobre el lienzo: como mucho tres, sin repetir texto.
import { h, icon } from './dom.js';

const MAX_ALERTS = 3;

export function createAlerts(container) {
  const alerts = []; // { message, element }

  function sync() {
    container.hidden = alerts.length === 0;
  }

  function remove(entry) {
    const at = alerts.indexOf(entry);
    if (at < 0) return;
    alerts.splice(at, 1);
    entry.element.remove();
    sync();
  }

  function push(message) {
    const text = String(message ?? '');
    if (text.trim() === '') return;
    if (alerts.some((entry) => entry.message === text)) return;
    const close = h('button', {
      type: 'button',
      class: 'btn btn-ghost btn-icon alert-close',
      title: 'Cerrar aviso',
    }, icon('close'), h('span', { class: 'visually-hidden', text: 'Cerrar aviso' }));
    const entry = {
      message: text,
      element: h('div', { class: 'alert' },
        h('span', { class: 'alert-text', text }),
        close),
    };
    close.addEventListener('click', () => remove(entry));
    alerts.push(entry);
    container.append(entry.element);
    while (alerts.length > MAX_ALERTS) {
      const oldest = alerts.shift();
      oldest.element.remove();
    }
    sync();
  }

  function clear() {
    alerts.length = 0;
    container.replaceChildren();
    sync();
  }

  if (container.classList) container.classList.add('alerts');
  container.replaceChildren();
  sync();
  return { push, clear };
}
