// Builds a sample Trading Paints style ZIP (24-bit paint + 32-bit spec) so external tools
// (tools/ffcheck.py + python zipfile) can validate what the browser writes.
import { encodeTGA } from '../io/tga.js';
import { encodeZip } from '../io/zip.js';

function sampleImage(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i++) data[i] = (i * 7) & 255;
  return { width, height, data };
}

const paint = encodeTGA(sampleImage(4, 2));
const spec = encodeTGA(sampleImage(3, 3), { alpha: true });
const zip = encodeZip([
  { name: 'car_123.tga', data: paint },
  { name: 'carpeta/ñandú_spec.tga', data: spec },
]);
window.__zipSample = Array.from(zip);
