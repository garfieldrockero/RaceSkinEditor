// Tutorial que explica sin bloquear: un anillo sobre el control y una burbuja al lado. No es un <dialog>
// porque los atajos se desactivan con un diálogo abierto, y aquí hay que poder seguir usando el editor.
import { h, icon } from './dom.js';
import { placeBox } from './place.js';
import { TOUR_UI } from './help-texts.js';

const RING_PAD = 3; // px alrededor del control
const GAP = 12; // px entre el control y la burbuja

const isShown = (element) => element.matches(':popover-open');
const hide = (element) => {
  if (isShown(element)) element.hidePopover();
};
const show = (element) => {
  if (!isShown(element)) element.showPopover();
};
const setPx = (element, name, value) => element.style.setProperty(name, `${Math.round(value)}px`);

/**
 * createTour(root, { steps, storage: { get(key), set(key, value) }, helpButton, say, carName })
 *   -> { start(), startIfFirstTime(), close(), isOpen(), notify(signal), refresh(), setSuspended(reason, on), focus() }
 * step = { id, title, text, signal, sides, align, target(): Element, bubbleAnchor?(): Element, focus?(): Element, enter?(), leave?() }
 */
export function createTour(root, { steps, storage, helpButton, say, carName }) {
  let index = 0;
  let open = false;
  let frame = 0;
  const done = new Set(); // señales vistas con el tutorial abierto
  const suspended = new Set(); // motivos por los que no se ve

  const ring = h('div', { class: 'tour-ring', popover: 'manual', 'aria-hidden': 'true' });
  const count = h('p', { class: 'tour-count' });
  const title = h('h2', { id: 'tour-title' });
  const text = h('p', { id: 'tour-text' });
  const doneNote = h('p', { class: 'tour-done', role: 'status' });
  const button = (name, label, extra, onClick) => h('button', {
    type: 'button', class: `btn${extra}`, text: label, data: { tour: name }, on: { click: onClick },
  });
  const goto = button('goto', TOUR_UI.goto, '', goToControl);
  const skip = button('skip', TOUR_UI.skip, '', close);
  const back = button('back', TOUR_UI.back, '', () => go(index - 1));
  const next = button('next', TOUR_UI.next, ' btn-primary', () => {
    if (index === steps.length - 1) close();
    else go(index + 1);
  });
  const bubble = h('div', {
    class: 'tour-bubble', popover: 'manual', role: 'dialog', 'aria-modal': 'false', 'aria-labelledby': 'tour-title',
  }, count, h('div', { 'aria-live': 'polite', 'aria-atomic': 'true' }, title, text), doneNote, goto,
  h('div', { class: 'tour-foot' }, skip, back, next),
  h('p', { class: 'hint', text: 'Puedes volver a verlo en «Ayuda».' }));

  const before = root.querySelector(':scope > .app');
  root.insertBefore(ring, before);
  root.insertBefore(bubble, before);

  function renderDone() {
    const isDone = done.has(steps[index].signal);
    if (isDone === (doneNote.childElementCount > 0)) return; // no se vuelve a anunciar
    doneNote.replaceChildren(...(isDone ? [icon('check'), h('span', { text: TOUR_UI.done })] : []));
  }

  function renderStep() {
    const step = steps[index];
    bubble.dataset.step = step.id;
    count.textContent = TOUR_UI.step(index + 1, steps.length);
    title.textContent = step.title;
    text.textContent = step.text.replaceAll('{car}', carName?.() || 'coche');
    const hadFocus = document.activeElement === back;
    back.disabled = index === 0;
    if (hadFocus && back.disabled) next.focus();
    next.textContent = index === steps.length - 1 ? TOUR_UI.finish : TOUR_UI.next;
    renderDone();
  }

  // Coloca (o esconde) el anillo y la burbuja según el paso y lo que haya delante.
  function render() {
    if (!open || suspended.size) {
      hide(bubble);
      hide(ring);
      return;
    }
    const step = steps[index];
    const target = step.target();
    const rect = target?.getBoundingClientRect();
    const visible = Boolean(rect && rect.width > 0 && rect.height > 0);
    if (visible) {
      // Estilos antes de enseñarlo: al abrirse no se desliza desde donde estaba.
      setPx(ring, 'left', rect.left - RING_PAD);
      setPx(ring, 'top', rect.top - RING_PAD);
      setPx(ring, 'inline-size', rect.width + 2 * RING_PAD);
      setPx(ring, 'block-size', rect.height + 2 * RING_PAD);
      show(ring);
    } else {
      hide(ring);
    }
    // Se mide desde la esquina: cerca de un borde la caja encogería.
    setPx(bubble, 'left', 0);
    setPx(bubble, 'top', 0);
    show(bubble);
    const anchor = step.bubbleAnchor?.() ?? target;
    const anchorRect = anchor?.getBoundingClientRect();
    const anchored = Boolean(anchorRect && anchorRect.width > 0 && anchorRect.height > 0);
    const { x, y } = placeBox(anchorRect ?? { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 },
      { width: bubble.offsetWidth, height: bubble.offsetHeight },
      { width: window.innerWidth, height: window.innerHeight },
      { sides: anchored ? step.sides : [], align: step.align, gap: GAP });
    setPx(bubble, 'left', x);
    setPx(bubble, 'top', y);
  }

  function refresh() {
    if (!open || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      render();
    });
  }

  function enter(at) {
    index = at;
    if (index >= 1) storage.set('tutorial', '1');
    const step = steps[index];
    step.enter?.();
    renderStep();
    step.target()?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    render();
  }

  function go(at) {
    if (at < 0 || at >= steps.length) return;
    steps[index].leave?.();
    enter(at);
  }

  // Un diálogo abierto tapa el editor: la burbuja espera a que se cierre.
  const dialogs = new MutationObserver(() => setSuspended('dialog', Boolean(document.querySelector('dialog[open]'))));

  function start({ moveFocus = true } = {}) {
    if (open) steps[index].leave?.();
    open = true;
    done.clear();
    dialogs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });
    suspended.delete('dialog');
    if (document.querySelector('dialog[open]')) suspended.add('dialog');
    enter(0);
    if (moveFocus) next.focus();
  }

  function startIfFirstTime() {
    if (storage.get('tutorial') === '1') return;
    const active = document.activeElement;
    start({ moveFocus: !active || active === document.body });
  }

  function close() {
    if (!open) return;
    const hadFocus = bubble.contains(document.activeElement);
    steps[index].leave?.();
    open = false;
    dialogs.disconnect();
    render();
    storage.set('tutorial', '1');
    say(TOUR_UI.closed);
    if (hadFocus) helpButton.focus();
  }

  function notify(signal) {
    if (!open) return;
    done.add(signal);
    if (steps[index].signal === signal) {
      const active = document.activeElement;
      if (!active?.matches('input, textarea, select')) next.focus();
    }
    renderDone();
    refresh();
  }

  function setSuspended(reason, on) {
    if (on === suspended.has(reason)) return;
    if (on) suspended.add(reason);
    else suspended.delete(reason);
    render();
  }

  function goToControl() {
    const step = steps[index];
    step.enter?.();
    (step.focus ?? step.target)()?.focus();
    refresh();
  }

  // Solo con el foco dentro: fuera, Escape es de la herramienta, la colocación o el menú.
  bubble.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  // Lo que puede mover los controles: tamaño, desplazamiento, pestañas y modos de vista.
  window.addEventListener('resize', refresh);
  document.addEventListener('scroll', refresh, true);
  document.addEventListener('click', refresh);
  document.addEventListener('keyup', refresh);

  return {
    start: () => start(),
    startIfFirstTime,
    close,
    isOpen: () => open,
    notify,
    refresh,
    setSuspended,
    focus: () => next.focus(),
  };
}
