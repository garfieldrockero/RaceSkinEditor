import { h, icon, keepFocus } from './dom.js';

// id = clave en manifest.files; alpha = opacidad con la que se superpone en la vista 2D.
export const GUIDES = [
  { id: 'wire', label: 'Wire', icon: 'wire', dot: '--guide-wire', alpha: 0.9 },
  { id: 'mask', label: 'Máscara', icon: 'mask', dot: '--guide-mask', alpha: 0.55 },
  { id: 'numbers', label: 'Números', icon: 'hash', dot: '--guide-numbers', alpha: 0.85 },
  { id: 'sponsors', label: 'Patrocinadores', icon: 'sponsor', dot: '--guide-sponsors', alpha: 0.85 },
  { id: 'mandatory', label: 'Obligatorio', icon: 'flag', dot: '--guide-mandatory', alpha: 1 },
  { id: 'decal', label: 'Adhesivos', icon: 'image', dot: '--guide-decal', alpha: 1 },
];

// renderGuides(el, guides, onToggle)
//   guides = GUIDES con pressed y available
export function renderGuides(el, guides, onToggle) {
  keepFocus(el, () => {
    el.replaceChildren(...guides.map((guide) => {
      const dot = h('span', { class: 'dot', 'aria-hidden': 'true' });
      dot.style.setProperty('--dot', `var(${guide.dot})`);
      return h('button', {
        type: 'button',
        class: 'btn',
        'aria-pressed': String(guide.pressed),
        title: guide.available ? undefined : 'Este coche no tiene esta guía',
        disabled: !guide.available,
        data: { guide: guide.id, focusKey: `guide:${guide.id}` },
        on: { click: () => onToggle(guide.id) },
      }, dot, icon(guide.icon), guide.label);
    }));
  });
}
