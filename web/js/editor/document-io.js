// Paso entre el documento en memoria (assets: Map<id, {image, name, mime}>) y el formato de fichero de
// io/project.js (project + Map<id, bytes PNG>). Lo usan «Guardar proyecto», «Importar» y el autoguardado.

import { IoError } from '../io/errors.js';

const DEFAULT_NAME = 'Diseño sin título';

/** Recursos que usa alguna capa, en orden de aparición. */
function usedAssets(doc) {
  const ids = new Set();
  for (const layer of [...doc.layers, ...doc.spec.layers]) {
    if ((layer.type === 'image' || layer.type === 'raster' || layer.type === 'pattern')
      && typeof layer.props?.asset === 'string') {
      ids.add(layer.props.asset);
    }
  }
  return [...ids];
}

async function encodePng(image) {
  let canvas = image;
  if (!(image instanceof HTMLCanvasElement)) {
    canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    canvas.getContext('2d').drawImage(image, 0, 0);
  }
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new IoError('project_asset', 'No se pudo codificar una imagen del proyecto como PNG.');
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Conversor con memoria: las imágenes del documento no cambian nunca (una pincelada crea otra), así que
 * cada una se codifica a PNG una sola vez y los autoguardados siguientes salen baratos.
 */
export function createDocCodec() {
  const cache = new WeakMap(); // image -> bytes PNG

  async function pngOf(image) {
    let bytes = cache.get(image);
    if (!bytes) {
      bytes = await encodePng(image);
      cache.set(image, bytes);
    }
    return bytes;
  }

  /** @returns {Promise<{project: object, assets: Map<string, Uint8Array>}>} */
  async function serialize(doc) {
    const assets = new Map();
    const declared = {};
    // De una en una, para no tener varios lienzos grandes a la vez.
    for (const id of usedAssets(doc)) {
      const asset = doc.assets.get(id);
      if (!asset) throw new IoError('project_missing', `Falta el recurso «${id}» del proyecto.`);
      assets.set(id, await pngOf(asset.image));
      declared[id] = { mime: 'image/png', name: asset.name };
    }
    const project = {
      format: 'skinsiracing-project', version: 1, car: doc.car, size: doc.size,
      layers: doc.layers, spec: { layers: doc.spec.layers }, assets: declared,
    };
    return { project, assets };
  }

  /**
   * `project` y `assets` ya validados (unpackProject o el autoguardado). Devuelve el documento para
   * la acción 'load'.
   */
  async function deserialize(project, assets) {
    const images = new Map();
    for (const [id, meta] of Object.entries(project.assets)) {
      const bytes = assets.get(id);
      let image;
      try {
        image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      } catch (_e) {
        throw new IoError('project_asset', `El recurso «${meta.name}» no es un PNG que se pueda leer.`);
      }
      cache.set(image, bytes);
      images.set(id, { image, name: meta.name, mime: 'image/png' });
    }
    return { ...project, assets: images };
  }

  return { serialize, deserialize };
}

/**
 * El trabajo autoguardado bajo `key` ({doc, savedAt}), o null si no hay. Lanza IoError('autosave_corrupt')
 * si hay algo que no se puede usar; antes queda apartado, para que el siguiente guardado no lo pierda.
 */
export async function recoverDocument(autosaveStore, codec, key, size) {
  const record = await autosaveStore.load(key);
  if (!record) return null;
  let problem = 'Es de otro coche o de otro tamaño de plantilla.';
  if (record.project.car === key && record.project.size === size) {
    try {
      return { doc: await codec.deserialize(record.project, record.assets), savedAt: record.savedAt };
    } catch (e) {
      problem = e.message;
    }
  }
  let copyKey = null;
  try {
    copyKey = await autosaveStore.quarantine(key);
  } catch (_e) {
    // el almacén no sobrescribe esa clave hasta que consiga copiarla
  }
  const failure = new IoError('autosave_corrupt', `${problem} Se conserva aparte en este navegador.`);
  failure.copyKey = copyKey; // para ofrecer la descarga
  throw failure;
}

// JSON con las claves ordenadas: el orden depende de por dónde haya pasado la capa.
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** ¿Tienen los dos documentos las mismas capas? Una imagen distinta tiene otro id de recurso. */
export function sameLayers(a, b) {
  return canonical([a.layers, a.spec.layers]) === canonical([b.layers, b.spec.layers]);
}

/** Nombre del fichero .skinproj a partir del nombre de la livery (saveBytes quita lo no admitido). */
export function projectFileName(name) {
  return `${String(name).trim().slice(0, 60) || DEFAULT_NAME}.skinproj`;
}
