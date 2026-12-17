// Pestaña «Diseño»: la galería de diseños oficiales y qué capa del documento cambia al usarla.
import { createDesignGallery } from './design-gallery.js';

const AUTO_NAME = /^(Base|Patrón|Diseño( [0-9]+)?)$/;
export const isAutoDesignName = (name) => AUTO_NAME.test(name);
// El mismo número que en la galería.
export const designName = (patterns, index) => {
  const at = patterns.indexOf(index);
  return at < 0 ? 'Diseño' : `Diseño ${at + 1}`;
};

// createDesignTab(container, { getStore(), defaultColors, isReady(), dispatch(action) -> bool,
//     showPaint(), say(message) })
//   -> { load(templateKey, patterns, patternColors), update(doc), focus() }
export function createDesignTab(container, api) {
  let patterns = [];
  let patternColors = new Map();
  let colors = [...api.defaultColors];
  let gestureCount = 0;
  let gesture = null;

  const colorsFor = (index) => {
    const own = patternColors.get(index);
    return Array.isArray(own) && own.length === 3 ? [...own] : [...api.defaultColors];
  };

  // La capa de diseño es la de tipo «pattern» que está más abajo en la pintura.
  const patternLayer = (doc) => doc.layers.find((layer) => layer.type === 'pattern') ?? null;

  const gallery = createDesignGallery(container, {
    onPick: pick,
    onColor: recolor,
    onCommit: () => {
      gesture = null;
    },
  });

  function pick(index) {
    if (!api.isReady()) return;
    const layer = patternLayer(api.getStore().getState().doc);
    const label = designName(patterns, index);
    const palette = colorsFor(index);
    if (layer?.locked) {
      api.say(`«${layer.name}» está bloqueada. Desbloquéala para cambiar de diseño.`);
      return;
    }
    api.showPaint();
    if (layer) {
      if (layer.props.index !== index || !layer.visible) {
        const ok = api.dispatch({
          type: 'updateLayer', id: layer.id,
          patch: {
            visible: true,
            props: { index, colors: palette },
            ...(isAutoDesignName(layer.name) ? { name: label } : {}),
          },
        });
        if (!ok) return;
      }
      api.dispatch({ type: 'select', id: layer.id });
    } else {
      // Encima de los rellenos de abajo: debajo de ellos no se vería.
      const layers = api.getStore().getState().doc.layers;
      let at = 0;
      while (layers[at]?.type === 'fill') at += 1;
      const ok = api.dispatch({
        type: 'addLayer', index: at,
        layer: { type: 'pattern', name: label, props: { index, colors: palette } },
      });
      if (!ok) return;
    }
    api.say(`${label} aplicado`);
  }

  function recolor(i, color) {
    colors = colors.map((old, j) => (j === i ? color : old));
    if (!api.isReady()) return;
    const layer = patternLayer(api.getStore().getState().doc);
    if (!layer) return; // se usarán al elegir un diseño
    if (layer.locked) {
      api.say(`«${layer.name}» está bloqueada. Desbloquéala para cambiar sus colores.`);
      return;
    }
    if (gesture === null) {
      gestureCount += 1;
      gesture = `design-${gestureCount}`;
    }
    const next = layer.props.colors.map((old, j) => (j === i ? color + old.slice(7) : old));
    api.dispatch({
      type: 'updateLayer', id: layer.id, target: 'paint', patch: { props: { colors: next } }, coalesce: gesture,
    });
  }

  return {
    load(templateKey, list, ownColors = new Map()) {
      patterns = list;
      patternColors = ownColors instanceof Map ? ownColors : new Map();
      colors = [...api.defaultColors];
      gesture = null;
      gallery.load(templateKey, list, patternColors);
    },
    update(doc) {
      const layer = patternLayer(doc);
      if (layer) colors = layer.props.colors.map((color) => color.slice(0, 7));
      gallery.update({ index: layer ? layer.props.index : null, colors });
    },
    focus() {
      const target = container.querySelector('.gallery-item[aria-pressed="true"]')
        ?? container.querySelector('.gallery-item');
      target?.focus();
    },
  };
}
