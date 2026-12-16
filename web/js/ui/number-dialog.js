// Diálogo «Poner número»: el dorsal y en qué huecos de la plantilla va.
import { h, token } from './dom.js';
import { colorField } from './color-field.js';

const NUMBER_RE = /^[0-9]{1,3}$/;
const PREVIEW = 480;

function placeName(slot, mirrorC) {
  if (mirrorC === null) return 'en la plantilla';
  const offset = slot.y + slot.h / 2 - mirrorC;
  if (Math.abs(offset) < slot.h / 2) return 'en el centro';
  return offset < 0 ? 'arriba' : 'abajo';
}

// createNumberDialog(dialog) -> { open({ slots, mirrorC, size, source, value, color }) }
//   color: { remembered: '#rrggbb'|'', suggest(choice) -> '#rrggbb' } o null para no preguntarlo.
//   -> Promise<{ value: string, choice: 'all'|'pick'|número de hueco, color: '#rrggbb'|null,
//        colorChosen: boolean } | null>
export function createNumberDialog(dialog) {
  const input = dialog.querySelector('#number-value');
  const error = dialog.querySelector('#number-error');
  const list = dialog.querySelector('[data-field="number-slots"]');
  const preview = dialog.querySelector('[data-field="number-preview"]');
  const confirm = dialog.querySelector('[data-number-action]');
  const ctx = preview.getContext('2d');
  let context = null;
  let answer = null;
  let color = null;
  let colorChosen = false; // la persona lo ha cambiado en esta apertura

  const colorInput = colorField({
    label: 'Color del número',
    onInput: (value) => {
      color = value;
      colorChosen = true;
    },
  });
  const colorBox = dialog.querySelector('[data-field="number-color"]');
  colorBox.replaceChildren(colorInput.element);

  const chosen = () => list.querySelector('input:checked')?.value ?? 'pick';
  const asChoice = (value) => (value === 'all' || value === 'pick' ? value : Number(value));

  // Sin un color recordado o elegido, el propuesto sigue al hueco marcado.
  function syncColor() {
    const wanted = context.color;
    if (!wanted || colorChosen) return;
    color = /^#[0-9a-f]{6}$/.test(wanted.remembered) ? wanted.remembered : wanted.suggest(asChoice(chosen()));
    colorInput.set(color);
  }
  const valid = () => NUMBER_RE.test(input.value);

  function sync() {
    const wrong = input.value !== '' && !valid();
    if (wrong) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    error.hidden = !wrong;
    confirm.disabled = !valid();
  }

  // La pintura actual con los huecos numerados como en la lista; los elegidos, resaltados.
  function draw() {
    const { slots, size, source } = context;
    const scale = PREVIEW / size;
    const pick = chosen();
    ctx.clearRect(0, 0, PREVIEW, PREVIEW);
    ctx.drawImage(source, 0, 0, PREVIEW, PREVIEW);
    ctx.font = `700 24px ${token('--font-ui')}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    slots.forEach((slot, i) => {
      const active = pick === 'all' || pick === String(i);
      const [x, y, w, hgt] = [slot.x, slot.y, slot.w, slot.h].map((n) => n * scale);
      ctx.strokeStyle = token('--surface-canvas');
      ctx.lineWidth = 7;
      ctx.strokeRect(x, y, w, hgt);
      ctx.strokeStyle = token(active ? '--accent' : '--text-muted');
      ctx.lineWidth = 3;
      ctx.strokeRect(x, y, w, hgt);
      ctx.fillStyle = token(active ? '--accent' : '--surface-raised');
      ctx.beginPath();
      ctx.arc(x, y, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = token(active ? '--on-accent' : '--text');
      ctx.fillText(String(i + 1), x, y + 1);
    });
  }

  function option(value, label, meta, checked) {
    return h('label', { class: 'option' },
      h('input', { type: 'radio', name: 'number-slot', value, checked }),
      h('span', { text: label }),
      h('span', { class: 'option-meta', text: meta }));
  }

  function accept() {
    if (!valid()) return;
    answer = { value: input.value, choice: asChoice(chosen()), color, colorChosen };
    dialog.close();
  }

  input.addEventListener('input', sync);
  list.addEventListener('change', () => {
    draw();
    syncColor();
  });
  confirm.addEventListener('click', accept);
  dialog.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('input:not([type="color"])')) {
      event.preventDefault();
      accept();
    }
  });

  function open({ slots, mirrorC, size, source, value, color: wanted }) {
    context = { slots, size, source, color: wanted };
    answer = null;
    color = null;
    colorChosen = false;
    colorBox.hidden = !wanted;
    input.value = NUMBER_RE.test(value) ? value : '';
    const options = slots.map((slot, i) =>
      option(String(i), `Hueco ${i + 1}`, `${placeName(slot, mirrorC)}, ${slot.w} × ${slot.h} px`, false));
    if (slots.length > 1) options.unshift(option('all', 'Todos los huecos', String(slots.length), true));
    options.push(option('pick', 'Elegir en la plantilla', slots.length ? 'con un clic' : 'sin huecos', !slots.length));
    list.replaceChildren(...options);
    if (slots.length === 1) list.querySelector('input').checked = true;
    preview.hidden = !slots.length;
    sync();
    draw();
    syncColor();
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => resolve(answer), { once: true });
      dialog.showModal();
      input.select();
    });
  }

  return { open };
}
