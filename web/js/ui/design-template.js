// Genera el ZIP «plantilla-<coche>.zip» para dibujar un diseño propio:
// plantilla.png (zonas pintables en blanco sobre gris, con las líneas de la malla),
// zonas.png (blanco donde se pinta, negro donde no), ejemplo-colores.png y LEEME.txt.
import { encodeZip } from '../io/zip.js';
import { token } from './dom.js';

const KEY_RE = /^[a-z0-9_-]{1,32}$/;
const SIZE_MIN = 512;
const SIZE_MAX = 4096;
const ZONE_ALPHA_LIMIT = 128;

const README = `PLANTILLA DE DISEÑO - <Coche> (<N> x <N> píxeles)

CÓMO USARLA
1. Abre plantilla.png en tu programa de dibujo (Photoshop, GIMP, Krita...) o pásasela a una IA de imágenes.
2. Dibuja tu diseño encima, en un PNG del mismo tamaño (<N> x <N>). Solo cuenta lo que cae en las zonas blancas
   de zonas.png; lo gris no se ve en el coche.
3. Cada pieza del coche está desplegada en plano: las líneas son la malla de la carrocería. Los dos costados
   aparecen por separado (uno de ellos al revés), igual que capó, techo/maletero y paragolpes.
4. Importa el PNG en el editor con «Importar diseño propio».

PARA PODER CAMBIAR LOS COLORES EN EL EDITOR (recomendado)
Usa solo tres colores puros, sin sombras ni degradados de otros tonos:
  - ROJO   (255, 0, 0)  = Color 1, la base del coche
  - VERDE  (0, 255, 0)  = Color 2
  - AZUL   (0, 0, 255)  = Color 3
Puedes usar blanco y negro/grises para detalles fijos. Mira ejemplo-colores.png.
Si usas otros colores, el diseño se importa igual pero con sus colores fijos.

TEXTO PARA PEGAR A UNA IA
"Te paso plantilla.png, la plantilla desplegada (UV) de la carrocería de un coche de carreras, de <N> x <N> píxeles.
Crea un diseño de carreras de <describe tu estilo> dibujado directamente sobre esa plantilla, del mismo tamaño y
alineado con sus piezas. Usa solo tres colores planos: rojo puro (255,0,0) para la base, verde puro (0,255,0) y azul
puro (0,0,255) para las formas; sin sombras, sin degradados, sin texto ni logos. Cubre todas las zonas blancas;
las zonas grises no importan. Devuélveme solo la imagen PNG de <N> x <N>, sin las líneas de la plantilla."
`;

function parseHex(value, label) {
  const text = typeof value === 'string' ? value.trim() : '';
  const match = /^#([0-9a-fA-F]{6})$/.exec(text);
  if (!match) throw new Error(`Falta el color ${label} de los tokens.`);
  const hex = match[1];
  return [
    parseInt(hex.slice(0, 2), 16),
    parseInt(hex.slice(2, 4), 16),
    parseInt(hex.slice(4, 6), 16),
  ];
}

function canvasOf(size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

async function loadImage(url) {
  const image = new Image();
  image.decoding = 'async';
  image.src = url;
  try {
    await image.decode();
  } catch (_cause) {
    throw new Error(`No se pudo cargar «${url}».`);
  }
  return image;
}

function pngBytes(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(async (blob) => {
        if (!blob || blob.type !== 'image/png') {
          reject(new Error('No se pudo crear el PNG de la plantilla.'));
          return;
        }
        try {
          resolve(new Uint8Array(await blob.arrayBuffer()));
        } catch (_cause) {
          reject(new Error('No se pudo leer el PNG de la plantilla.'));
        }
      }, 'image/png');
    } catch (_cause) {
      reject(new Error('No se pudo crear el PNG de la plantilla.'));
    }
  });
}

async function fetchExample(templateKey, firstPattern) {
  const file = `patterns/${String(firstPattern).padStart(3, '0')}.png`;
  let response;
  try {
    response = await fetch(`templates/${templateKey}/${file}`);
  } catch (_cause) {
    throw new Error(`No se pudo leer «${file}» de la plantilla.`);
  }
  if (!response.ok) throw new Error(`No se pudo leer «${file}» de la plantilla.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    throw new Error(`«${file}» no es un PNG de la plantilla.`);
  }
  return bytes;
}

/**
 * Construye el ZIP de la plantilla para dibujar.
 * @param {{ templateKey: string, carName: string, size: number, patterns: number[] }} options
 * @returns {Promise<{ name: string, bytes: Uint8Array }>}
 */
export async function buildTemplateZip({ templateKey, carName, size, patterns }) {
  if (typeof templateKey !== 'string' || !KEY_RE.test(templateKey)) {
    throw new Error('El código de la plantilla no es válido.');
  }
  if (!Number.isInteger(size) || size < SIZE_MIN || size > SIZE_MAX) {
    throw new Error('El tamaño de la plantilla no es válido.');
  }
  const list = Array.isArray(patterns) ? patterns : [];
  const first = list[0];
  if (!Number.isInteger(first) || first < 0 || first > 999) {
    throw new Error('Esta plantilla no tiene un diseño de ejemplo.');
  }
  const paperHex = token('--template-paper');
  const paintHex = token('--template-paint');
  const lineHex = token('--template-line');
  const offHex = token('--template-zone-off');
  const paper = parseHex(paperHex, 'de fondo');
  const paint = parseHex(paintHex, 'de pintura');
  parseHex(lineHex, 'de línea');
  const off = parseHex(offHex, 'de zona oculta');

  const [maskImage, wireImage, exampleBytes] = await Promise.all([
    loadImage(`templates/${templateKey}/mask.png`),
    loadImage(`templates/${templateKey}/wire.png`),
    fetchExample(templateKey, first),
  ]);

  // La máscara del PSD es alfa 0 donde se pinta y alfa 255 donde tapa (comprobado: wire.png cae en alfa 0).
  const maskCanvas = canvasOf(size);
  const maskCtx = maskCanvas.getContext('2d', { willReadFrequently: true });
  maskCtx.drawImage(maskImage, 0, 0, size, size);
  const maskData = maskCtx.getImageData(0, 0, size, size).data;

  const plantilla = canvasOf(size);
  const ctx = plantilla.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = paperHex;
  ctx.fillRect(0, 0, size, size);

  const paintLayer = canvasOf(size);
  const paintCtx = paintLayer.getContext('2d', { willReadFrequently: true });
  const paintPixels = paintCtx.createImageData(size, size);
  for (let i = 0; i < maskData.length; i += 4) {
    const alpha = 255 - maskData[i + 3];
    paintPixels.data[i] = paint[0];
    paintPixels.data[i + 1] = paint[1];
    paintPixels.data[i + 2] = paint[2];
    paintPixels.data[i + 3] = alpha;
  }
  paintCtx.putImageData(paintPixels, 0, 0);
  ctx.drawImage(paintLayer, 0, 0);

  // Las dos líneas de wire.png (blanca y verde) pasan a gris oscuro conservando su alfa.
  const lineLayer = canvasOf(size);
  const lineCtx = lineLayer.getContext('2d', { willReadFrequently: true });
  lineCtx.drawImage(wireImage, 0, 0, size, size);
  lineCtx.globalCompositeOperation = 'source-in';
  lineCtx.fillStyle = lineHex;
  lineCtx.fillRect(0, 0, size, size);
  lineCtx.globalCompositeOperation = 'source-over';
  ctx.drawImage(lineLayer, 0, 0);

  const zonas = canvasOf(size);
  const zonasCtx = zonas.getContext('2d', { willReadFrequently: true });
  const zonesPixels = zonasCtx.createImageData(size, size);
  for (let i = 0; i < maskData.length; i += 4) {
    const painted = maskData[i + 3] < ZONE_ALPHA_LIMIT;
    const rgb = painted ? paint : off;
    zonesPixels.data[i] = rgb[0];
    zonesPixels.data[i + 1] = rgb[1];
    zonesPixels.data[i + 2] = rgb[2];
    zonesPixels.data[i + 3] = 255;
  }
  zonasCtx.putImageData(zonesPixels, 0, 0);

  const [plantillaBytes, zonasBytes] = await Promise.all([pngBytes(plantilla), pngBytes(zonas)]);
  const displayName = typeof carName === 'string' && carName.trim() !== ''
    ? carName.trim().slice(0, 80)
    : templateKey;
  const readme = README.replaceAll('<Coche>', displayName).replaceAll('<N>', String(size));
  const readmeBytes = new TextEncoder().encode(readme);
  const bytes = encodeZip([
    { name: 'plantilla.png', data: plantillaBytes },
    { name: 'zonas.png', data: zonasBytes },
    { name: 'ejemplo-colores.png', data: exampleBytes },
    { name: 'LEEME.txt', data: readmeBytes },
  ]);
  return { name: `plantilla-${templateKey}.zip`, bytes };
}
