// Acabados: cambiar la capa de acabado seleccionada y «Acabado de esta capa» (una copia en el spec).
import { createFinishPanel } from './finish-panel.js';
import { FINISHES, channelsToColor, finishIdFor, finishLayerFor, tintImage } from '../editor/finishes.js';
import { MAX_ASSET_PIXELS } from '../editor/brush.js';
import { canAddLayer, isValidId, LAYER_LIMIT_MESSAGE } from '../editor/store.js';
import { normalizeMirrorMode } from '../editor/layers.js';

const AUTO_NAME = 'Acabado: ';

// Color de la capa si todo ella es de un solo acabado, o null.
function colorOf(layer) {
  const p = layer?.props;
  if (!p) return null;
  const list = p.color ? [p.color] : (p.colors ?? p.stops?.map((stop) => stop.color) ?? []);
  return list.length && list.every((color) => color === list[0]) ? list[0].slice(0, 7) : null;
}

// Parche de props que pinta toda la capa con `color`, o null si la capa no tiene colores (imagen, pincel).
function recolorPatch(layer, color) {
  const p = layer.props;
  const keep = (old) => color + old.slice(7);
  if (typeof p.color === 'string') return { color: keep(p.color) };
  if (p.colors) return { colors: p.colors.map(keep) };
  if (p.stops) return { stops: p.stops.map((stop) => ({ offset: stop.offset, color: keep(stop.color) })) };
  return null;
}

// createFinishActions(container, { getStore(), isReady(), getSelected(), dispatch(action) -> bool,
//     brushing() -> bool, setBrushColor(color), say(message), fail(message) })
//   -> { update(), finishOf(paintLayerId) -> id|'none'|'custom', apply(paintLayer, id|'none') }
export function createFinishActions(container, api) {
  let gestureCount = 0;
  let gesture = null;

  const nextKey = (prefix) => {
    gestureCount += 1;
    return `${prefix}-${gestureCount}`;
  };

  const panel = createFinishPanel(container, {
    finishes: FINISHES,
    onFinish: (color) => {
      gesture = null;
      setColor(color);
      gesture = null;
    },
    onChannels: ([r, g, b]) => setColor(channelsToColor(r, g, b)),
    onCommit: () => {
      gesture = null;
    },
  });

  // Los botones y deslizadores del panel, sobre el mapa de acabado.
  function setColor(color) {
    if (!api.isReady()) return;
    const label = FINISHES.find((finish) => finish.color === color)?.label ?? 'personalizado';
    if (api.brushing()) {
      api.setBrushColor(color);
      panel.update(color);
      api.say(`Pincel con acabado ${label.toLowerCase()}`);
      return;
    }
    const layer = api.getSelected();
    if (layer?.locked) {
      api.say(`«${layer.name}» está bloqueada. Desbloquéala para cambiar su acabado.`);
      return;
    }
    gesture ??= nextKey('finish');
    const name = `${AUTO_NAME}${label}`;
    const props = layer ? recolorPatch(layer, color) : null;
    if (props) {
      const patch = layer.name.startsWith(AUTO_NAME) ? { name, props } : { props };
      if (!api.dispatch({ type: 'updateLayer', id: layer.id, target: 'spec', patch, coalesce: gesture })) return;
    } else if (!api.dispatch({
      type: 'addLayer', target: 'spec', coalesce: gesture, layer: { type: 'fill', name, props: { color } },
    })) {
      return;
    }
    api.say(`Acabado ${label.toLowerCase()} aplicado`);
  }

  const specLayers = () => api.getStore().getState().doc.spec.layers;

  function finishOf(paintLayerId) {
    const layer = specLayers().find((item) => item.id === finishIdFor(paintLayerId));
    if (!layer) return 'none';
    if (layer.type === 'image' || layer.type === 'raster') {
      // El color está en los píxeles; se recuerda en el nombre del recurso.
      const name = api.getStore().getState().doc.assets.get(layer.props.asset)?.name ?? '';
      return FINISHES.find((finish) => name === `${AUTO_NAME}${finish.id}`)?.id ?? 'custom';
    }
    const color = colorOf(layer);
    return FINISHES.find((finish) => finish.color === color)?.id ?? 'custom';
  }

  // Recurso teñido para las capas de imagen o de pincel.
  function tintedLayer(paintLayer, finish) {
    const { doc } = api.getStore().getState();
    const source = doc.assets.get(paintLayer.props.asset)?.image;
    if (!source) throw new Error('falta la imagen de la capa.');
    const image = tintImage(source, finish.color);
    let pixels = image.width * image.height;
    for (const asset of doc.assets.values()) pixels += asset.image.width * asset.image.height;
    if (pixels > MAX_ASSET_PIXELS) throw new Error('las imágenes del proyecto superan el máximo.');
    let n = 1;
    while (doc.assets.has(`f${n}`)) n += 1;
    const asset = `f${n}`;
    api.getStore().dispatch({
      type: 'addAsset', id: asset, image, name: `${AUTO_NAME}${finish.id}`, mime: 'image/png',
    });
    // La silueta se hereda del alfa de la imagen; el tinte del logo no pasa al acabado.
    const props = paintLayer.type === 'image'
      ? { ...paintLayer.props, asset, tint: null }
      : { ...paintLayer.props, asset };
    return {
      id: finishIdFor(paintLayer.id),
      type: paintLayer.type,
      name: `Acabado de ${paintLayer.name}`.slice(0, 200),
      visible: paintLayer.visible,
      locked: false,
      opacity: 1,
      blend: 'source-over',
      mirror: paintLayer.mirror === true,
      mirrorMode: normalizeMirrorMode(paintLayer.mirrorMode),
      props,
    };
  }

  // Las copias siguen el orden de sus capas de pintura: si no, el acabado de la base taparía los demás.
  function insertionIndex(paintLayerId) {
    const paint = api.getStore().getState().doc.layers.map((layer) => layer.id);
    const mine = paint.indexOf(paintLayerId);
    const at = specLayers().findIndex((layer) => layer.id.startsWith('f-') && paint.indexOf(layer.id.slice(2)) > mine);
    return at < 0 ? specLayers().length : at;
  }

  // «Acabado de esta capa»: quita la copia anterior y pone otra con la forma actual, en un paso de deshacer.
  function apply(paintLayer, finishId) {
    if (!api.isReady()) return;
    const id = finishIdFor(paintLayer.id);
    const old = specLayers().find((layer) => layer.id === id);
    if (old?.locked) {
      api.say(`«${old.name}» está bloqueada. Desbloquéala en el mapa de acabado para cambiarla.`);
      return;
    }
    const finish = FINISHES.find((item) => item.id === finishId) ?? null;
    if (!finish && !old) return;
    const coalesce = nextKey('layer-finish');
    try {
      let layer = null;
      if (finish) {
        // Antes de crear el recurso teñido: si la capa no va a entrar, quedaría huérfano.
        if (!old && !canAddLayer(api.getStore().getState().doc)) throw new Error(LAYER_LIMIT_MESSAGE);
        if (!isValidId(id)) throw new Error('el identificador de la capa es demasiado largo.');
        layer = finishLayerFor(paintLayer, finish.color) ?? tintedLayer(paintLayer, finish);
      }
      const at = old ? specLayers().indexOf(old) : insertionIndex(paintLayer.id);
      if (old) api.getStore().dispatch({ type: 'removeLayer', id, target: 'spec', coalesce });
      if (layer) api.getStore().dispatch({ type: 'addLayer', target: 'spec', index: at, layer, coalesce });
    } catch (e) {
      api.fail(`No se pudo aplicar el acabado: ${e.message}`);
      api.dispatch({ type: 'select', id: paintLayer.id });
      return;
    }
    api.dispatch({ type: 'select', id: paintLayer.id });
    api.say(finish
      ? `Acabado ${finish.label.toLowerCase()} copiado en «${paintLayer.name}»`
      : `Acabado quitado de «${paintLayer.name}»`);
  }

  return {
    update() {
      panel.update(colorOf(api.getSelected()));
    },
    finishOf,
    apply,
  };
}
