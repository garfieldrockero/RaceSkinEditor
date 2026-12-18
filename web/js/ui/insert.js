// Poner cosas donde se quiera: logo, número, texto, «Colocar con un clic», soltar y pegar.
import { layerBox } from '../editor/hittest.js';
import { movePatch } from '../editor/transform.js';
import { findSlots, slotRotation } from '../editor/guide-slots.js';
import { readImage } from './image-import.js';

const FONT = 'Arial Black';
const TEXT_SIZE = 160;
const NUMBER_HEIGHT = 0.85; // del alto del hueco
const SLOT_SCAN = 512;
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/svg+xml']);
const IMAGE_NAME_RE = /\.(png|jpe?g|svg)$/i;
const PLACE_HINT = 'Haz clic en la plantilla o en el coche para colocarlo. Esc cancela.';
const SLOT_HINT = 'Haz clic en un hueco resaltado de la plantilla, o en el coche. Esc cancela.';
const ONLY_IMAGES = 'Solo se pueden soltar o pegar imágenes PNG, JPG o SVG.';

const SIDE_MARGIN = 0.16; // de la plantilla: más cerca del eje están el techo y el capó

// Giro inicial de un logo o un texto puesto en `at`. En el costado de arriba de la plantilla los textos
// oficiales van a 180 grados. Es costado lo que queda lejos del eje, tiene reflejo dentro de la plantilla y
// no sale en 3D ni ahí ni en el reflejo: donde hay 3D el resultado se ve y no se adivina.
// `covered(x, y)` puede faltar (sin WebGL): entonces decide solo la geometría.
export function sideRotation(at, { size, mirrorC, covered }) {
  if (!Number.isFinite(mirrorC)) return 0;
  const other = 2 * mirrorC - at.y;
  if (mirrorC - at.y <= size * SIDE_MARGIN || other > size) return 0;
  return covered?.(at.x, at.y) || covered?.(at.x, other) ? 0 : 180;
}

// Parche de props que deja un texto o una imagen a `rotation` sin mover su centro. El texto gira sobre
// su anclaje, así que hay que corregirlo; la imagen gira sobre su centro.
export function turnPatch(layer, rotation, { measureText, assets }) {
  if (layer.type !== 'text') return { rotation };
  const before = layerBox(layer, { measureText, assets });
  const after = layerBox({ ...layer, props: { ...layer.props, rotation } }, { measureText, assets });
  return {
    rotation,
    x: Math.round(layer.props.x + before.cx - after.cx),
    y: Math.round(layer.props.y + before.cy - after.cy),
  };
}

export function halfTurn(rotation) {
  const turned = rotation + 180;
  return turned > 180 ? turned - 360 : turned;
}

export const isTyping = (target) => Boolean(target?.matches?.(
  'textarea, [contenteditable="true"], input:not([type="range"], [type="color"], [type="checkbox"], [type="radio"])'));

// Mueve el anclaje para que el centro de la tinta, y no el anclaje, caiga en `at`.
function centredText(props, at, measureText) {
  const box = layerBox({ type: 'text', props }, { measureText });
  return { ...props, x: Math.round(props.x + at.x - box.cx), y: Math.round(props.y + at.y - box.cy) };
}

// El dorsal centrado en el hueco: 85 % de su alto, menos si no cabe a lo ancho. Tumbado (90 grados),
// el alto de las cifras va a lo ancho del hueco.
export function numberProps(slot, value, rotation, color, measureText) {
  const at = { x: slot.x + slot.w / 2, y: slot.y + slot.h / 2 };
  const [along, across] = rotation % 180 === 0 ? [slot.w, slot.h] : [slot.h, slot.w];
  const props = {
    text: value, font: FONT, size: Math.min(4096, Math.max(8, Math.round(across * NUMBER_HEIGHT))), weight: 900,
    x: at.x, y: at.y, rotation, color, align: 'center',
  };
  const ink = measureText(props);
  const width = ink.left + ink.right;
  if (width > along) props.size = Math.max(8, Math.floor((props.size * along) / width));
  return centredText(props, at, measureText);
}

const NUMBER_COLORS = ['#f2f2ee', '#15181e']; // claro y oscuro

// Luminancia relativa (WCAG) de un color sRGB de 0 a 255.
function luminance(r, g, b) {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

// El claro o el oscuro: el que mejor se lee en el peor de los huecos (`backgrounds`, sus luminancias).
export function numberColorFor(backgrounds) {
  if (!backgrounds.length) return NUMBER_COLORS[1];
  const worst = NUMBER_COLORS.map((color) => {
    const own = luminance(...[1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)));
    return Math.min(...backgrounds.map((background) => contrast(own, background)));
  });
  return worst[0] > worst[1] ? NUMBER_COLORS[0] : NUMBER_COLORS[1];
}

// createInsert(api) -> { logo(), number(), text(), move(layer) }
//   api = {
//     viewport, placement, view2d, numberDialog, logoInput, measureText,
//     getViewer(), getStore(), getCar(), getTemplate(), getPaintCanvas(), generation() (cambia con el coche),
//     isReady(), prepare() (deja la herramienta «Seleccionar»), dispatch(action) -> bool,
//     covered(x, y) -> bool (¿se ve en 3D?), placeImage(image, name, at, rotation) -> nombre, color() (de las capas nuevas), layerAdded(type),
//     recall(key), remember(key, value), say(message), fail(message),
//   }
export function createInsert(api) {
  const { placement, measureText } = api;
  const slotCache = new WeakMap(); // plantilla -> huecos
  let count = 0;

  const size = () => api.getCar().paintSize;
  const centre = () => ({ x: size() / 2, y: size() / 2 });
  const inside = (at) => at.x >= 0 && at.y >= 0 && at.x <= size() && at.y <= size();
  const mirrorC = () => api.getTemplate().mirror?.c ?? null;
  const rotationAt = (at) => sideRotation(at, { size: size(), mirrorC: mirrorC(), covered: api.covered });

  // Empieza a colocar; `put(at)` crea o mueve cuando se sabe dónde.
  function ask(put, { hint = PLACE_HINT, slots } = {}) {
    placement.start({
      hint, slots, center: centre(),
      onPlace: (at) => {
        if (!inside(at)) {
          api.say('Haz clic dentro de la plantilla.');
          return false;
        }
        put(at);
        return true;
      },
    });
  }

  function addLayer(layer, coalesce) {
    return api.dispatch({ type: 'addLayer', layer, coalesce });
  }

  function addImageAt(image, name, at) {
    try {
      api.say(`Imagen añadida: ${api.placeImage(image, name, at, rotationAt(at))}`);
      api.layerAdded('image');
    } catch (e) {
      api.fail(`No se pudo añadir «${name}»: ${e.message}`);
    }
  }

  // Lee el fichero; null si no se puede o si entretanto se ha cambiado de coche.
  async function read(file, name) {
    const generation = api.generation();
    try {
      api.say(`Leyendo «${name}»…`);
      const image = await readImage(file);
      return generation === api.generation() && api.isReady() ? image : null;
    } catch (e) {
      api.fail(`No se pudo añadir «${name}»: ${e.message}`);
      return null;
    }
  }

  // ---------- Logo ----------

  function logo() {
    if (!api.isReady()) return;
    placement.cancel();
    api.logoInput.value = '';
    api.logoInput.click();
  }

  api.logoInput.addEventListener('change', async () => {
    const file = api.logoInput.files[0];
    if (!file || !api.isReady()) return;
    const image = await read(file, file.name);
    if (!image) return;
    api.prepare();
    ask((at) => addImageAt(image, file.name, at));
  });

  // ---------- Texto ----------

  function text() {
    if (!api.isReady()) return;
    api.prepare();
    ask((at) => {
      const props = centredText({
        text: 'Texto', font: FONT, size: TEXT_SIZE, weight: 900, x: at.x, y: at.y, rotation: rotationAt(at),
        color: api.color(), align: 'center',
      }, at, measureText);
      if (addLayer({ type: 'text', props })) {
        api.say('Texto añadido');
        api.layerAdded('text');
      }
    });
  }

  // ---------- Número ----------

  async function slotsOf(template) {
    let slots = slotCache.get(template);
    if (slots) return slots;
    const file = template.fileOf('numbers');
    slots = [];
    if (file) {
      const image = await template.ensure(file);
      const canvas = document.createElement('canvas');
      canvas.width = SLOT_SCAN;
      canvas.height = SLOT_SCAN;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0, SLOT_SCAN, SLOT_SCAN);
      slots = findSlots(ctx.getImageData(0, 0, SLOT_SCAN, SLOT_SCAN), size());
    }
    slotCache.set(template, slots);
    return slots;
  }

  // Lo que se ve debajo del número: la pintura y, encima, las pegatinas obligatorias (los cuadros y
  // círculos del dorsal vienen ahí). Devuelve (hueco) -> luminancia media.
  async function backdrop() {
    const canvas = document.createElement('canvas');
    canvas.width = SLOT_SCAN;
    canvas.height = SLOT_SCAN;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(api.getPaintCanvas(), 0, 0, SLOT_SCAN, SLOT_SCAN);
    const template = api.getTemplate();
    for (const file of ['mandatory', 'decal'].map((name) => template.fileOf(name))) {
      if (!file) continue;
      try {
        ctx.drawImage(await template.ensure(file), 0, 0, SLOT_SCAN, SLOT_SCAN);
      } catch (_e) {
        // la plantilla ya ha avisado; vale con lo que haya
      }
    }
    const scale = SLOT_SCAN / size();
    return (slot) => {
      const x = Math.max(0, Math.floor(slot.x * scale));
      const y = Math.max(0, Math.floor(slot.y * scale));
      const w = Math.max(1, Math.min(SLOT_SCAN - x, Math.round(slot.w * scale)));
      const hgt = Math.max(1, Math.min(SLOT_SCAN - y, Math.round(slot.h * scale)));
      const { data } = ctx.getImageData(x, y, w, hgt);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += luminance(data[i], data[i + 1], data[i + 2]);
      return sum / (data.length / 4);
    };
  }

  function addNumber(slot, value, slots, color, coalesce) {
    const index = slots.indexOf(slot);
    const rotation = index >= 0
      ? slotRotation(slot, slots, mirrorC())
      : rotationAt({ x: slot.x + slot.w / 2, y: slot.y + slot.h / 2 });
    const props = numberProps(slot, value, rotation, color, measureText);
    const name = index >= 0 && slots.length > 1 ? `Número ${value}, hueco ${index + 1}` : `Número ${value}`;
    return addLayer({ type: 'text', name, props }, coalesce);
  }

  // Un clic dentro de un hueco lo centra y ajusta; fuera, va donde se pulsó.
  // `colorOf(hueco)` da el color cuando ya se sabe dónde va.
  function pickSlot(value, slots, colorOf) {
    ask((at) => {
      const hit = slots.find((s) => at.x >= s.x && at.x <= s.x + s.w && at.y >= s.y && at.y <= s.y + s.h);
      const w = Math.round(size() * 0.08);
      const hgt = Math.round(size() * 0.06);
      const slot = hit ?? { x: at.x - w / 2, y: at.y - hgt / 2, w, h: hgt };
      if (addNumber(slot, value, slots, colorOf(slot))) {
        api.say(`Número ${value} añadido`);
        api.layerAdded('number');
      }
    }, { hint: slots.length ? SLOT_HINT : PLACE_HINT, slots });
  }

  async function number() {
    if (!api.isReady()) return;
    api.prepare();
    const generation = api.generation();
    let slots = [];
    try {
      slots = await slotsOf(api.getTemplate());
    } catch (e) {
      api.fail(`No se pudieron leer los huecos del número: ${e.message}`);
    }
    if (generation !== api.generation() || document.querySelector('dialog[open]')) return;
    // En el mapa de acabado el color es un acabado, no un color que se elija aquí.
    const spec = api.getStore().getState().target === 'spec';
    const under = await backdrop();
    if (generation !== api.generation() || document.querySelector('dialog[open]')) return;
    const automatic = (list) => numberColorFor(list.map(under));
    const result = await api.numberDialog.open({
      slots, mirrorC: mirrorC(), size: size(), source: api.getPaintCanvas(), value: api.recall('number'),
      rotations: slots.map((slot) => slotRotation(slot, slots, mirrorC())),
      color: spec ? null : {
        remembered: api.recall('number-color'),
        suggest: (choice) => automatic(Number.isInteger(choice) ? [slots[choice]] : slots),
      },
    });
    if (!result || generation !== api.generation() || !api.isReady()) return;
    const { value, choice, color, colorChosen } = result;
    api.remember('number', value);
    if (colorChosen) api.remember('number-color', color);
    if (choice === 'pick') {
      // Sin color elegido, el que se lea en el sitio donde se pulse.
      const fixed = colorChosen || api.recall('number-color') !== '';
      pickSlot(value, slots, (slot) => {
        if (spec) return api.color();
        return fixed ? color : automatic([slot]);
      });
      return;
    }
    const targets = choice === 'all' ? slots : [slots[choice]];
    count += 1;
    const coalesce = `number-${count}`; // todos los huecos son un solo paso de deshacer
    let added = 0;
    for (const slot of targets) {
      if (!addNumber(slot, value, slots, spec ? api.color() : color, coalesce)) break;
      added += 1;
    }
    if (!added) return;
    api.say(added === 1 ? `Número ${value} añadido` : `Número ${value} añadido en ${added} huecos`);
    api.layerAdded('number');
  }

  // ---------- Mover una capa con un clic ----------

  function move(layer) {
    if (!api.isReady()) return;
    api.prepare();
    const { target } = api.getStore().getState();
    ask((at) => {
      const { doc } = api.getStore().getState();
      const current = (target === 'spec' ? doc.spec.layers : doc.layers).find((item) => item.id === layer.id);
      if (!current || current.locked) {
        api.say(current ? `«${current.name}» está bloqueada.` : 'La capa ya no está.');
        return;
      }
      const box = layerBox(current, { measureText, assets: doc.assets });
      if (!box) return;
      let props = movePatch(current, at.x - box.cx, at.y - box.cy);
      // Si seguía con el giro de su sitio, toma el del sitio nuevo; un giro puesto a mano se respeta.
      if (props && (current.type === 'text' || current.type === 'image')) {
        const was = rotationAt({ x: box.cx, y: box.cy });
        const wanted = rotationAt(at);
        if (current.props.rotation === was && was !== wanted) {
          const moved = { ...current, props: { ...current.props, ...props } };
          props = { ...props, ...turnPatch(moved, wanted, { measureText, assets: doc.assets }) };
        }
      }
      if (props && api.dispatch({ type: 'updateLayer', id: current.id, target, patch: { props } })) {
        api.say(`Colocada: ${current.name}`);
      }
    });
  }

  // ---------- Soltar y pegar ----------

  const [canvas3d, canvas2d] = ['#view-3d canvas', '#view-2d canvas'].map((s) => api.viewport.querySelector(s));

  // Punto de plantilla bajo el puntero (en 2D o sobre el coche), o el centro.
  function pointUnder(pointer) {
    let at = null;
    if (pointer?.target === canvas2d) at = api.view2d.clientToDoc(pointer.x, pointer.y);
    else if (pointer?.target === canvas3d) at = api.getViewer()?.pickUV(pointer.x, pointer.y);
    return at && inside(at) ? { x: at.x, y: at.y } : centre();
  }

  async function addFiles(files, pointer, pasted) {
    const images = files.filter((file) => IMAGE_TYPES.has(file.type) || IMAGE_NAME_RE.test(file.name));
    if (!images.length) {
      api.fail(ONLY_IMAGES);
      return;
    }
    api.prepare();
    const at = pointUnder(pointer); // antes de leer: la vista puede cambiar mientras tanto
    for (const file of images) {
      const name = pasted ? 'Imagen pegada' : file.name;
      const image = await read(file, name);
      if (image) addImageAt(image, name, at);
    }
  }

  const carriesFiles = (event) => Boolean(event.dataTransfer?.types.includes('Files'));
  const accepts = (event) =>
    api.viewport.contains(event.target) && api.isReady() && !document.querySelector('dialog[open]');

  // En toda la ventana: si no, soltar un fichero fuera del lienzo haría que el navegador lo abriera.
  window.addEventListener('dragover', (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = accepts(event) ? 'copy' : 'none';
  });
  window.addEventListener('drop', (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    if (!accepts(event)) return;
    addFiles([...event.dataTransfer.files], { x: event.clientX, y: event.clientY, target: event.target }, false);
  });

  let hover = null;
  api.viewport.addEventListener('pointermove', (event) => {
    hover = { x: event.clientX, y: event.clientY, target: event.target };
  });
  api.viewport.addEventListener('pointerleave', () => {
    hover = null;
  });

  document.addEventListener('paste', (event) => {
    if (!api.isReady() || isTyping(event.target) || document.querySelector('dialog[open]')) return;
    const files = [...(event.clipboardData?.files ?? [])];
    if (!files.length) return;
    event.preventDefault();
    addFiles(files, hover, true);
  });

  return { logo, number, text, move };
}
