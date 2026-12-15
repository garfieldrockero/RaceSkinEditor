import { h, icon, keepFocus } from './dom.js';

// renderGuides(el, guides, onToggle)
//   el       = div[data-field="guide-list"]
//   guides   = MOCK_GUIDES con el estado pressed actual
//   onToggle = (id) => void
export function renderGuides(el, guides, onToggle) {
  keepFocus(el, () => {
    const buttons = guides.map(guide => {
      const dot = h('span', { class: 'dot', 'aria-hidden': 'true' });
      dot.style.setProperty('--dot', `var(${guide.dot})`);
      return h('button', {
        type: 'button',
        class: 'btn',
        'aria-pressed': String(guide.pressed),
        data: { guide: guide.id, focusKey: `guide:${guide.id}` },
        on: { click: () => onToggle(guide.id) },
      }, dot, icon(guide.icon), guide.label);
    });
    el.replaceChildren(...buttons);
  });
}
