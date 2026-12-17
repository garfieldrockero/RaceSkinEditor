// Lee y valida los modelos 3D que importa la persona (.glb, .gltf + .bin u .obj).
// Todo fichero importado es hostil: se comprueban tamaños, cabeceras, extensiones y geometría antes de cargarlo.
// El GLB saneado se entrega sin imágenes, texturas, animaciones, skins ni cámaras.

import { IoError } from './errors.js';

export const MODEL_LIMITS = { file: 64 << 20, total: 96 << 20, json: 8 << 20 };

const MAX_VERTICES = 2_000_000;
const MAX_INDICES = 3_000_000;
const MAX_NODES = 10_000;
const MAX_ACCESSORS = 10_000;
const MAX_BUFFER_VIEWS = 10_000;
const MAX_ACCESSOR_BYTES = 256 << 20;
const MAX_MESHES = 4_096;
const MAX_PRIMITIVES = 16_384;
const MAX_MATERIALS = 64;
const MAX_NAME = 200;
const MAX_OBJ_LINES = 3_000_000;
const MAX_OBJ_LINE_BYTES = 65_536;
const MAX_OBJ_VERTEX_LINES = 2_000_000;
const MAX_OBJ_TRIANGLES = 1_000_000;
const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const DATA_OCTET = 'data:application/octet-stream;base64,';
const DATA_GLTF = 'data:application/gltf-buffer;base64,';

const SELECT_ONE = 'Elige un solo modelo: un .glb, un .gltf (con su .bin) o un .obj.';
const DAMAGED = 'El fichero .glb está dañado o no es un modelo glTF 2.0.';
const COMPRESSED = 'El modelo está comprimido (Draco o meshopt) y no se puede abrir. Expórtalo sin compresión.';
const EXTERNAL_BUFFER = 'El .glb apunta a ficheros de fuera; expórtalo con todo dentro.';
const NO_UV = 'El modelo no tiene coordenadas UV: no se puede pintar.';
const TOO_MANY_VERTICES = 'El modelo es demasiado grande (más de 2 millones de vértices).';
const MODEL_TOO_BIG = 'El modelo ocupa más de 64 MB.';
const GLTF_TOO_BIG = 'El fichero .gltf ocupa más de 8 MB y no se puede abrir.';
const TOO_MANY_MATERIALS = 'El modelo tiene más de 64 materiales y no se puede abrir.';
const LONG_MATERIAL_NAME = 'El nombre de un material supera los 200 caracteres y no se puede abrir.';

const SAFE_EXTENSIONS = new Set([
  'KHR_mesh_quantization', 'KHR_texture_transform', 'KHR_texture_basisu', 'EXT_texture_webp',
]);
const COMPRESSED_EXTENSIONS = ['KHR_draco_mesh_compression', 'EXT_meshopt_compression'];
const COMPONENT_SIZES = new Map([[5120, 1], [5121, 1], [5122, 2], [5123, 2], [5125, 4], [5126, 4]]);
const TYPE_COUNTS = new Map([['SCALAR', 1], ['VEC2', 2], ['VEC3', 3], ['VEC4', 4], ['MAT4', 16]]);

function invalid(message) {
  return new IoError('model_invalid', message);
}

function damaged() {
  return invalid(DAMAGED);
}

function align4(n) {
  const rem = n % 4;
  return rem === 0 ? n : n + (4 - rem);
}

function toUint8(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

function fileName(file) {
  const name = file?.name;
  return typeof name === 'string' ? name : (name == null ? '' : String(name));
}

function extensionOf(file) {
  const name = fileName(file);
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

async function readStreamBytes(file, onProgress) {
  let reader;
  try {
    reader = file.stream().getReader();
  } catch (_e) {
    throw invalid('No se pudo leer uno de los ficheros del modelo.');
  }
  const chunks = [];
  let loaded = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || typeof value.byteLength !== 'number') continue;
      if (loaded + value.byteLength > MODEL_LIMITS.file) {
        try {
          await reader.cancel();
        } catch (_e) {
          // el flujo ya está cerrado
        }
        throw invalid('Uno de los ficheros del modelo ocupa más de 64 MB y no se puede abrir.');
      }
      chunks.push(value);
      loaded += value.byteLength;
      onProgress?.(loaded);
    }
  } catch (error) {
    if (error instanceof IoError) throw error;
    throw invalid('No se pudo leer uno de los ficheros del modelo.');
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function readBytes(file, onProgress) {
  if (!file || (typeof file.stream !== 'function' && typeof file.arrayBuffer !== 'function')) {
    throw invalid('No se pudo leer uno de los ficheros del modelo.');
  }
  let bytes;
  if (typeof file.stream === 'function') {
    bytes = await readStreamBytes(file, onProgress);
  } else {
    let buffer;
    try {
      buffer = await file.arrayBuffer();
    } catch (_e) {
      throw invalid('No se pudo leer uno de los ficheros del modelo.');
    }
    bytes = toUint8(buffer);
    if (bytes === null) throw invalid('No se pudo leer uno de los ficheros del modelo.');
    onProgress?.(bytes.length);
  }
  if (bytes.length > MODEL_LIMITS.file) {
    throw invalid('Uno de los ficheros del modelo ocupa más de 64 MB y no se puede abrir.');
  }
  return bytes;
}

function decodeBase64(text) {
  let binary;
  try {
    binary = atob(text);
  } catch (_e) {
    throw invalid('El búfer incrustado del .gltf tiene base64 no válido.');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i) & 0xff;
  return out;
}

function isObjSpace(byte) {
  return byte === 0x20 || byte === 0x09 || byte === 0x0d;
}

function objTokenKind(bytes, start, length) {
  const first = bytes[start];
  if (length === 1) {
    if (first === 0x76) return 1; // v
    if (first === 0x66) return 4; // f
    if (first === 0x6f) return 5; // o
    if (first === 0x67) return 6; // g
    if (first === 0x73) return 7; // s
    return 0;
  }
  if (length === 2 && first === 0x76) {
    const second = bytes[start + 1];
    if (second === 0x74) return 2; // vt
    if (second === 0x6e) return 3; // vn
    return 0;
  }
  if (length === 6 && first === 0x75) {
    if (bytes[start + 1] === 0x73 && bytes[start + 2] === 0x65 && bytes[start + 3] === 0x6d
      && bytes[start + 4] === 0x74 && bytes[start + 5] === 0x6c) return 8; // usemtl
    if (bytes[start + 1] === 0x73 && bytes[start + 2] === 0x65 && bytes[start + 3] === 0x6d
      && bytes[start + 4] === 0x61 && bytes[start + 5] === 0x70) return 9; // usemap
  }
  if (length === 6 && first === 0x6d) {
    if (bytes[start + 1] === 0x74 && bytes[start + 2] === 0x6c && bytes[start + 3] === 0x6c
      && bytes[start + 4] === 0x69 && bytes[start + 5] === 0x62) return 10; // mtllib
  }
  return 0;
}

function hashBytes(bytes, start, end) {
  let hash = 2166136261;
  for (let i = start; i < end; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function sameBytesRange(bytes, start, end, stored) {
  if (end - start !== stored.length) return false;
  for (let i = 0; i < stored.length; i++) {
    if (bytes[start + i] !== stored[i]) return false;
  }
  return true;
}

// Pre-escaneo en bytes, sin decodificar a cadena: acota líneas, vértices, triángulos, instrucciones
// permitidas y materiales antes de que OBJLoader.parse reserve memoria.
function checkObjBytes(value) {
  const bytes = toUint8(value);
  if (bytes === null) throw invalid('El archivo .obj no es válido.');
  if (bytes.includes(0)) throw invalid('El archivo .obj contiene un byte nulo y no se puede abrir.');

  const length = bytes.length;
  let lineCount = 0;
  let vertexLines = 0;
  let triangles = 0;
  const materialBuckets = new Map();
  let materialCount = 0;
  let pos = 0;
  while (pos < length) {
    let end = pos;
    while (end < length && bytes[end] !== 0x0a) {
      end += 1;
      if (end - pos > MAX_OBJ_LINE_BYTES) {
        throw invalid('El archivo .obj tiene una línea de más de 64 KB y no se puede abrir.');
      }
    }
    lineCount += 1;
    if (lineCount > MAX_OBJ_LINES) {
      throw invalid('El archivo .obj tiene más de 3 millones de líneas y no se puede abrir.');
    }

    let p = pos;
    while (p < end && isObjSpace(bytes[p])) p += 1;
    if (p < end && bytes[p] !== 0x23) { // una línea vacía o que empieza por # se salta
      let tokenEnd = p;
      while (tokenEnd < end && !isObjSpace(bytes[tokenEnd])) tokenEnd += 1;
      const kind = objTokenKind(bytes, p, tokenEnd - p);
      if (kind === 0) {
        throw invalid('El archivo .obj contiene una instrucción no permitida y no se puede abrir.');
      }
      if (kind <= 3) {
        vertexLines += 1;
        if (vertexLines > MAX_OBJ_VERTEX_LINES) {
          throw invalid('El archivo .obj tiene más de 2 millones de líneas de vértices y no se puede abrir.');
        }
      } else if (kind === 4) {
        let q = tokenEnd;
        let tokens = 0;
        while (q < end) {
          while (q < end && isObjSpace(bytes[q])) q += 1;
          if (q >= end) break;
          tokens += 1;
          while (q < end && !isObjSpace(bytes[q])) q += 1;
          if (tokens > 2) {
            triangles += 1;
            if (triangles > MAX_OBJ_TRIANGLES) {
              throw invalid('El archivo .obj tiene más de 1 millón de triángulos y no se puede abrir.');
            }
          }
        }
      } else if (kind === 8) {
        let nameStart = tokenEnd;
        while (nameStart < end && isObjSpace(bytes[nameStart])) nameStart += 1;
        let nameEnd = end;
        while (nameEnd > nameStart && isObjSpace(bytes[nameEnd - 1])) nameEnd -= 1;
        const byteLength = nameEnd - nameStart;
        if (byteLength > MAX_NAME * 4) {
          throw invalid('El nombre de un material del archivo .obj supera los 200 caracteres y no se puede abrir.');
        }
        const hash = hashBytes(bytes, nameStart, nameEnd);
        let bucket = materialBuckets.get(hash);
        let seen = false;
        if (bucket !== undefined) {
          for (const stored of bucket) {
            if (sameBytesRange(bytes, nameStart, nameEnd, stored)) {
              seen = true;
              break;
            }
          }
        }
        if (!seen) {
          let name;
          try {
            name = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(nameStart, nameEnd));
          } catch (_e) {
            throw invalid('El archivo .obj no es texto UTF-8 válido.');
          }
          if (name.length > MAX_NAME) {
            throw invalid('El nombre de un material del archivo .obj supera los 200 caracteres y no se puede abrir.');
          }
          if (materialCount >= MAX_MATERIALS) {
            throw invalid('El archivo .obj tiene más de 64 materiales y no se puede abrir.');
          }
          if (bucket === undefined) {
            bucket = [];
            materialBuckets.set(hash, bucket);
          }
          bucket.push(bytes.slice(nameStart, nameEnd));
          materialCount += 1;
        }
      }
    }

    if (end >= length) break;
    pos = end + 1;
  }

  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (_e) {
    throw invalid('El archivo .obj no es texto UTF-8 válido.');
  }
}

// Monta un GLB con el JSON (relleno con espacios) y, si `includeBin`, el trozo BIN (relleno con ceros).
function packGlb(json, bin, includeBin) {
  let text;
  try {
    text = JSON.stringify(json);
  } catch (_e) {
    throw damaged();
  }
  if (typeof text !== 'string') throw damaged();
  const jsonBytes = new TextEncoder().encode(text);
  const jsonLength = align4(jsonBytes.length);
  const binBytes = bin ?? new Uint8Array(0);
  const binLength = includeBin ? align4(binBytes.length) : 0;
  const total = 12 + 8 + jsonLength + (includeBin ? 8 + binLength : 0);
  if (total > 0xffffffff) throw invalid('El modelo es demasiado grande y no se puede abrir.');

  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(jsonBytes, 20);
  for (let i = 20 + jsonBytes.length; i < 20 + jsonLength; i++) out[i] = 0x20;
  if (includeBin) {
    const binStart = 20 + jsonLength;
    view.setUint32(binStart, binLength, true);
    view.setUint32(binStart + 4, CHUNK_BIN, true);
    out.set(binBytes, binStart + 8);
  }
  return out;
}

function readExtensionList(json, key) {
  const value = json[key];
  if (value === undefined) return null;
  if (!Array.isArray(value) || !value.every((name) => typeof name === 'string')) throw damaged();
  return value;
}

function sanitizeGlbBytes(bytes) {
  if (bytes.length < 20) throw damaged();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw damaged();
  if (view.getUint32(4, true) !== 2) throw damaged();
  if (view.getUint32(8, true) !== bytes.length) throw damaged();
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== CHUNK_JSON) throw damaged();
  if (jsonLength === 0 || jsonLength % 4 !== 0 || jsonLength > MODEL_LIMITS.json) throw damaged();
  const jsonStart = 20;
  const jsonEnd = jsonStart + jsonLength;
  if (jsonEnd > bytes.length) throw damaged();

  let bin = null;
  if (jsonEnd < bytes.length) {
    if (jsonEnd + 8 > bytes.length) throw damaged();
    const binLength = view.getUint32(jsonEnd, true);
    if (view.getUint32(jsonEnd + 4, true) !== CHUNK_BIN) throw damaged();
    if (jsonEnd + 8 + binLength !== bytes.length) throw damaged();
    bin = bytes.subarray(jsonEnd + 8, jsonEnd + 8 + binLength);
  }

  let json;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(jsonStart, jsonEnd));
    json = JSON.parse(text);
  } catch (_e) {
    throw damaged();
  }
  if (json === null || typeof json !== 'object' || Array.isArray(json)) throw damaged();
  if (!json.asset || typeof json.asset !== 'object' || Array.isArray(json.asset) || json.asset.version !== '2.0') {
    throw damaged();
  }

  const used = readExtensionList(json, 'extensionsUsed');
  const required = readExtensionList(json, 'extensionsRequired');
  if (used !== null && COMPRESSED_EXTENSIONS.some((ext) => used.includes(ext))) throw invalid(COMPRESSED);
  if (required !== null) {
    if (COMPRESSED_EXTENSIONS.some((ext) => required.includes(ext))) throw invalid(COMPRESSED);
    for (const ext of required) {
      if (!SAFE_EXTENSIONS.has(ext) && !ext.startsWith('KHR_materials_')) {
        throw invalid(`El modelo necesita la extensión ${ext}, que no se puede abrir.`);
      }
    }
  }

  for (const key of ['images', 'textures', 'samplers', 'animations', 'skins', 'cameras']) delete json[key];
  delete json.extensions;
  if (Array.isArray(json.scenes)) {
    for (const scene of json.scenes) {
      if (scene && typeof scene === 'object' && !Array.isArray(scene)) delete scene.extensions;
    }
  }

  if (json.materials !== undefined && !Array.isArray(json.materials)) throw damaged();
  if (Array.isArray(json.materials)) {
    if (json.materials.length > MAX_MATERIALS) throw invalid(TOO_MANY_MATERIALS);
    for (const material of json.materials) {
      if (!material || typeof material !== 'object' || Array.isArray(material)) continue;
      if (material.name !== undefined) {
        if (typeof material.name !== 'string') throw damaged();
        if (material.name.length > MAX_NAME) throw invalid(LONG_MATERIAL_NAME);
      }
      const pbr = material.pbrMetallicRoughness;
      if (pbr && typeof pbr === 'object' && !Array.isArray(pbr)) {
        delete pbr.baseColorTexture;
        delete pbr.metallicRoughnessTexture;
      }
      delete material.normalTexture;
      delete material.occlusionTexture;
      delete material.emissiveTexture;
      delete material.extensions;
    }
  }
  if (json.nodes !== undefined && !Array.isArray(json.nodes)) throw damaged();
  if (Array.isArray(json.nodes)) {
    if (json.nodes.length > MAX_NODES) {
      throw invalid('El modelo tiene demasiados nodos y no se puede abrir.');
    }
    for (const node of json.nodes) {
      if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
      delete node.skin;
      delete node.camera;
      delete node.weights;
      delete node.extensions;
    }
  }
  if (used !== null) {
    const kept = used.filter((ext) => ext === 'KHR_mesh_quantization');
    if (kept.length > 0) json.extensionsUsed = kept;
    else delete json.extensionsUsed;
  }
  if (required !== null) {
    const kept = required.filter((ext) => ext === 'KHR_mesh_quantization');
    if (kept.length > 0) json.extensionsRequired = kept;
    else delete json.extensionsRequired;
  }

  const buffers = json.buffers === undefined ? [] : json.buffers;
  if (!Array.isArray(buffers) || buffers.length > 1) throw damaged();
  let bufferByteLength = 0;
  if (buffers.length === 1) {
    const buffer = buffers[0];
    if (!buffer || typeof buffer !== 'object' || Array.isArray(buffer)) throw damaged();
    if (Object.prototype.hasOwnProperty.call(buffer, 'uri')) throw invalid(EXTERNAL_BUFFER);
    if (!Number.isSafeInteger(buffer.byteLength) || buffer.byteLength < 0) throw damaged();
    const binLength = bin === null ? 0 : bin.length;
    if (buffer.byteLength > binLength) throw damaged();
    bufferByteLength = buffer.byteLength;
    delete buffer.extensions;
  }

  const bufferViews = json.bufferViews === undefined ? [] : json.bufferViews;
  if (!Array.isArray(bufferViews)) throw damaged();
  if (bufferViews.length > MAX_BUFFER_VIEWS) {
    throw invalid('El modelo tiene demasiados bufferViews y no se puede abrir.');
  }
  for (const bufferView of bufferViews) {
    if (!bufferView || typeof bufferView !== 'object' || Array.isArray(bufferView)) throw damaged();
    if (buffers.length !== 1 || bufferView.buffer !== 0) throw damaged();
    const offset = bufferView.byteOffset === undefined ? 0 : bufferView.byteOffset;
    if (!Number.isSafeInteger(offset) || offset < 0) throw damaged();
    if (!Number.isSafeInteger(bufferView.byteLength) || bufferView.byteLength < 0) throw damaged();
    if (offset + bufferView.byteLength > bufferByteLength) throw damaged();
    if (bufferView.byteStride !== undefined
      && (!Number.isSafeInteger(bufferView.byteStride) || bufferView.byteStride <= 0)) throw damaged();
    delete bufferView.extensions;
  }

  const accessors = json.accessors === undefined ? [] : json.accessors;
  if (!Array.isArray(accessors)) throw damaged();
  if (accessors.length > MAX_ACCESSORS) {
    throw invalid('El modelo tiene demasiados accessors y no se puede abrir.');
  }
  const accessorCounts = new Array(accessors.length);
  const referencedViews = new Uint8Array(bufferViews.length);
  const maxReferencedViewBytes = Math.min(bufferByteLength * 2, MAX_ACCESSOR_BYTES);
  let referencedViewBytes = 0;
  let accessorBytes = 0;
  for (let i = 0; i < accessors.length; i++) {
    const accessor = accessors[i];
    if (!accessor || typeof accessor !== 'object' || Array.isArray(accessor)) throw damaged();
    if (Object.prototype.hasOwnProperty.call(accessor, 'sparse')) {
      throw invalid('El modelo usa accessors sparse y no se puede abrir.');
    }
    if (accessor.bufferView === undefined) {
      throw invalid('El modelo usa accessors sin bufferView y no se puede abrir.');
    }
    if (accessor.normalized !== undefined) {
      if (typeof accessor.normalized !== 'boolean') throw damaged();
      if (accessor.normalized && (accessor.componentType === 5126 || accessor.componentType === 5125)) {
        throw damaged();
      }
    }
    const count = accessor.count;
    if (!Number.isSafeInteger(count) || count <= 0) throw damaged();
    if (count > MAX_INDICES) {
      throw invalid('El modelo tiene accessors con demasiados elementos y no se puede abrir.');
    }
    if (!Number.isSafeInteger(accessor.bufferView) || accessor.bufferView < 0
      || accessor.bufferView >= bufferViews.length) throw damaged();
    const bufferView = bufferViews[accessor.bufferView];
    const componentSize = COMPONENT_SIZES.get(accessor.componentType);
    const typeCount = TYPE_COUNTS.get(accessor.type);
    if (componentSize === undefined || typeCount === undefined) throw damaged();
    const elementSize = componentSize * typeCount;
    const byteOffset = accessor.byteOffset === undefined ? 0 : accessor.byteOffset;
    if (!Number.isSafeInteger(byteOffset) || byteOffset < 0) throw damaged();
    const stride = bufferView.byteStride === undefined ? elementSize : bufferView.byteStride;
    if (!Number.isSafeInteger(stride) || stride <= 0) throw damaged();
    const needed = byteOffset + (count - 1) * stride + elementSize;
    if (!Number.isSafeInteger(needed) || needed > bufferView.byteLength) throw damaged();
    const accessorSize = count * elementSize;
    if (accessorSize > bufferByteLength) throw damaged();
    accessorBytes += accessorSize;
    if (accessorBytes > MAX_ACCESSOR_BYTES) {
      throw invalid('El modelo declara demasiados datos en sus accessors y no se puede abrir.');
    }
    if (referencedViews[accessor.bufferView] === 0) {
      referencedViews[accessor.bufferView] = 1;
      referencedViewBytes += bufferView.byteLength;
      if (referencedViewBytes > maxReferencedViewBytes) {
        throw invalid('El modelo repite demasiados datos en sus bufferViews y no se puede abrir.');
      }
    }
    accessorCounts[i] = count;
    delete accessor.extensions;
  }

  const meshes = json.meshes === undefined ? [] : json.meshes;
  if (!Array.isArray(meshes)) throw damaged();
  if (meshes.length > MAX_MESHES) {
    throw invalid('El modelo tiene demasiadas mallas y no se puede abrir.');
  }
  let vertexTotal = 0;
  let primitiveTotal = 0;
  let hasUV = false;
  for (const mesh of meshes) {
    if (!mesh || typeof mesh !== 'object' || Array.isArray(mesh)) throw damaged();
    delete mesh.extensions;
    delete mesh.weights;
    const primitives = mesh.primitives === undefined ? [] : mesh.primitives;
    if (!Array.isArray(primitives)) throw damaged();
    for (const primitive of primitives) {
      if (!primitive || typeof primitive !== 'object' || Array.isArray(primitive)) throw damaged();
      primitiveTotal += 1;
      if (primitiveTotal > MAX_PRIMITIVES) {
        throw invalid('El modelo tiene demasiadas primitivas y no se puede abrir.');
      }
      delete primitive.extensions;
      delete primitive.targets;
      if (primitive.mode !== undefined && primitive.mode !== 4) {
        throw invalid('El modelo usa primitivas que no son triángulos y no se puede abrir.');
      }
      const attributes = primitive.attributes;
      if (!attributes || typeof attributes !== 'object' || Array.isArray(attributes)) throw damaged();
      if (attributes.POSITION === undefined) throw damaged();
      let positionCount = null;
      for (const name of Object.keys(attributes)) {
        const index = attributes[name];
        if (!Number.isSafeInteger(index) || index < 0 || index >= accessors.length) throw damaged();
        const accessor = accessors[index];
        const count = accessorCounts[index];
        if (count > MAX_VERTICES) throw invalid(TOO_MANY_VERTICES);
        if (name === 'POSITION') {
          if (accessor.type !== 'VEC3' || accessor.componentType !== 5126) throw damaged();
          positionCount = count;
          vertexTotal += count;
          if (vertexTotal > MAX_VERTICES) throw invalid(TOO_MANY_VERTICES);
        } else if (name === 'TEXCOORD_0') {
          if (accessor.type !== 'VEC2') throw damaged();
          hasUV = true;
        }
        if (positionCount !== null && count !== positionCount) {
          throw invalid('Los atributos de una primitiva no tienen el mismo número de vértices.');
        }
      }
      // Object.keys recorre POSITION antes o después de los demás atributos; comprueba también
      // los que aparezcan antes que POSITION.
      const positionIndex = attributes.POSITION;
      const positionTotal = accessorCounts[positionIndex];
      for (const name of Object.keys(attributes)) {
        const index = attributes[name];
        if (accessorCounts[index] !== positionTotal) {
          throw invalid('Los atributos de una primitiva no tienen el mismo número de vértices.');
        }
      }
      if (primitive.indices !== undefined) {
        const index = primitive.indices;
        if (!Number.isSafeInteger(index) || index < 0 || index >= accessors.length) throw damaged();
        const accessor = accessors[index];
        if (accessor.type !== 'SCALAR' || accessor.componentType !== 5121
          && accessor.componentType !== 5123 && accessor.componentType !== 5125) throw damaged();
        if (accessorCounts[index] > MAX_INDICES) {
          throw invalid('El modelo tiene demasiados índices y no se puede abrir.');
        }
      }
    }
  }
  if (!hasUV) throw invalid(NO_UV);

  return packGlb(json, bin, bin !== null);
}

/**
 * Sanea un GLB para dárselo al visor: valida cabecera, extensión, buffers, accessors y UV, y quita
 * imágenes, texturas, animaciones, skins y cámaras. Lanza IoError('model_invalid') si no vale.
 * @param {Uint8Array|ArrayBuffer} bytes
 * @returns {Uint8Array}
 */
export function sanitizeGlb(bytes) {
  const data = toUint8(bytes);
  if (data === null) throw damaged();
  return sanitizeGlbBytes(data);
}

async function gltfToGlb(file, otherFiles, hooks = {}) {
  const track = typeof hooks.track === 'function' ? hooks.track : null;
  const onCheck = typeof hooks.onCheck === 'function' ? hooks.onCheck : null;
  const declaredSize = file?.size;
  if (typeof declaredSize !== 'number' || !Number.isFinite(declaredSize) || declaredSize < 0) {
    throw invalid('No se pudo leer uno de los ficheros del modelo.');
  }
  if (declaredSize > MODEL_LIMITS.json) {
    throw invalid(GLTF_TOO_BIG);
  }
  const raw = await readBytes(file, track ? track(file) : null);
  if (raw.length > MODEL_LIMITS.json) {
    throw invalid(GLTF_TOO_BIG);
  }
  let json;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    json = JSON.parse(text);
  } catch (_e) {
    throw invalid('El archivo .gltf no es un JSON UTF-8 válido.');
  }
  if (json === null || typeof json !== 'object' || Array.isArray(json)) {
    throw invalid('El archivo .gltf no es un modelo glTF válido.');
  }

  const inputBuffers = json.buffers === undefined ? [] : json.buffers;
  if (!Array.isArray(inputBuffers)) throw invalid('El archivo .gltf no tiene una lista de buffers válida.');
  const offsets = new Array(inputBuffers.length);
  let total = 0;
  for (let i = 0; i < inputBuffers.length; i++) {
    const buffer = inputBuffers[i];
    if (!buffer || typeof buffer !== 'object' || Array.isArray(buffer)) {
      throw invalid('El archivo .gltf no es válido.');
    }
    if (!Number.isSafeInteger(buffer.byteLength) || buffer.byteLength < 0) {
      throw invalid('El archivo .gltf no es válido.');
    }
    if (buffer.uri !== undefined && typeof buffer.uri !== 'string') {
      throw invalid(`Falta el fichero ${String(buffer.uri)} del modelo.`);
    }
    offsets[i] = total;
    total = align4(total + buffer.byteLength);
    if (total > MODEL_LIMITS.total) {
      throw invalid(MODEL_TOO_BIG);
    }
  }

  const views = json.bufferViews === undefined ? [] : json.bufferViews;
  if (!Array.isArray(views)) throw invalid('El archivo .gltf no es válido.');
  for (const view of views) {
    if (!view || typeof view !== 'object' || Array.isArray(view)) throw invalid('El archivo .gltf no es válido.');
    const oldBuffer = view.buffer;
    if (!Number.isSafeInteger(oldBuffer) || oldBuffer < 0 || oldBuffer >= inputBuffers.length) {
      throw invalid('El archivo .gltf no es válido.');
    }
    const oldOffset = view.byteOffset === undefined ? 0 : view.byteOffset;
    if (!Number.isSafeInteger(oldOffset) || oldOffset < 0) throw invalid('El archivo .gltf no es válido.');
    if (!Number.isSafeInteger(view.byteLength) || view.byteLength < 0) {
      throw invalid('El archivo .gltf no es válido.');
    }
    if (oldOffset + view.byteLength > inputBuffers[oldBuffer].byteLength) {
      throw invalid('El archivo .gltf no es válido.');
    }
    view.buffer = 0;
    view.byteOffset = offsets[oldBuffer] + oldOffset;
  }

  json.buffers = [{ byteLength: total }];
  let mountedLength;
  try {
    const previewText = JSON.stringify(json);
    if (typeof previewText !== 'string') throw new Error('json');
    mountedLength = 12 + 8 + align4(new TextEncoder().encode(previewText).length) + 8 + align4(total);
  } catch (_e) {
    throw invalid('El archivo .gltf no es un modelo glTF válido.');
  }
  if (mountedLength > MODEL_LIMITS.file) throw invalid(MODEL_TOO_BIG);

  const merged = new Uint8Array(total);
  const cache = new Map();
  for (let i = 0; i < inputBuffers.length; i++) {
    const buffer = inputBuffers[i];
    const byteLength = buffer.byteLength;
    const uri = buffer.uri;
    let source;
    if (typeof uri === 'string' && (uri.startsWith(DATA_OCTET) || uri.startsWith(DATA_GLTF))) {
      const prefix = uri.startsWith(DATA_OCTET) ? DATA_OCTET : DATA_GLTF;
      source = decodeBase64(uri.slice(prefix.length));
      if (source.length < byteLength) {
        throw invalid('El búfer incrustado del .gltf es más pequeño de lo que indica el modelo.');
      }
    } else {
      const label = typeof uri === 'string' ? uri : String(uri);
      if (typeof uri !== 'string' || uri.includes('/') || uri.includes('\\') || uri.includes('..')
        || uri.includes(':')) {
        throw invalid(`Falta el fichero ${label} del modelo.`);
      }
      const match = otherFiles.find((candidate) => fileName(candidate) === uri);
      if (!match) throw invalid(`Falta el fichero ${label} del modelo.`);
      if (!cache.has(match)) cache.set(match, await readBytes(match, track ? track(match) : null));
      source = cache.get(match);
      if (source.length < byteLength) throw invalid(`El fichero ${label} del modelo está incompleto.`);
    }
    merged.set(source.subarray(0, byteLength), offsets[i]);
  }

  const glb = packGlb(json, merged, true);
  if (glb.length > MODEL_LIMITS.file) throw invalid(MODEL_TOO_BIG);
  await onCheck?.();
  return sanitizeGlb(glb);
}

/**
 * Lee los ficheros elegidos para importar un modelo: un .glb, un .gltf con su .bin o un .obj.
 * Comprueba los tamaños antes de leer nada. Rechaza con IoError('model_invalid').
 * @param {ArrayLike<File|Blob>} files
 * @param {{ onRead?: (fraction: number) => void, onCheck?: () => void|Promise<void> }} [options]
 * @returns {Promise<{name: string, format: 'glb'|'obj', bytes: Uint8Array}>}
 */
export async function readModelFiles(files, options = {}) {
  const onRead = typeof options?.onRead === 'function' ? options.onRead : null;
  const onCheck = typeof options?.onCheck === 'function' ? options.onCheck : null;
  let list;
  if (Array.isArray(files)) list = files;
  else if (files !== null && files !== undefined && typeof files[Symbol.iterator] === 'function') list = Array.from(files);
  else list = [];

  let totalSize = 0;
  for (const file of list) {
    if (!file || typeof file !== 'object') throw invalid('No se pudo leer uno de los ficheros del modelo.');
    const size = file.size;
    if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) {
      throw invalid('No se pudo leer uno de los ficheros del modelo.');
    }
    if (size > MODEL_LIMITS.file) {
      throw invalid('Uno de los ficheros del modelo ocupa más de 64 MB y no se puede abrir.');
    }
    totalSize += size;
    if (totalSize > MODEL_LIMITS.total) {
      throw invalid('Los ficheros del modelo suman más de 96 MB y no se pueden abrir.');
    }
  }

  const mains = list.filter((file) => {
    const ext = extensionOf(file);
    return ext === 'glb' || ext === 'gltf' || ext === 'obj';
  });
  if (mains.length !== 1) throw invalid(SELECT_ONE);
  const main = mains[0];
  const name = fileName(main);
  const ext = extensionOf(main);

  let readDone = 0;
  const track = (file) => {
    let last = 0;
    return (loaded) => {
      const safe = Number.isFinite(loaded) ? Math.max(0, loaded) : 0;
      readDone += Math.max(0, safe - last);
      last = safe;
      if (!onRead) return;
      const fraction = totalSize > 0 ? Math.min(1, readDone / totalSize) : 1;
      onRead(fraction);
    };
  };

  if (ext === 'glb') {
    const bytes = await readBytes(main, track(main));
    if (onCheck) await onCheck();
    return { name, format: 'glb', bytes: sanitizeGlb(bytes) };
  }
  if (ext === 'gltf') {
    const others = list.filter((file) => file !== main);
    const bytes = await gltfToGlb(main, others, { track, onCheck });
    return { name, format: 'glb', bytes };
  }
  const bytes = await readBytes(main, track(main));
  if (onCheck) await onCheck();
  checkObjBytes(bytes);
  return { name, format: 'obj', bytes };
}

/**
 * Revalida los bytes de un modelo leído de IndexedDB y devuelve su versión saneada.
 * Lanza IoError('model_invalid') si no vale.
 * @param {string} format 'glb' u 'obj'
 * @param {Uint8Array|ArrayBuffer} bytes
 * @returns {Uint8Array}
 */
export function checkModelRecordBytes(format, bytes) {
  if (format === 'glb') {
    return sanitizeGlb(bytes);
  }
  if (format === 'obj') {
    checkObjBytes(bytes);
    const data = toUint8(bytes);
    if (data === null) throw invalid('El archivo .obj no es válido.');
    return data.slice();
  }
  throw invalid('El formato del modelo guardado no es válido.');
}
