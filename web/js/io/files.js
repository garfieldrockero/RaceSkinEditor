// Único módulo de io con DOM: guardar, leer ficheros del usuario y nombres de exportación.

import { IoError } from './errors.js';

function safeFileName(name) {
  const cleaned = String(name ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .trim()
    .slice(0, 120);
  return cleaned === '' || cleaned === '.' || cleaned === '..' ? 'archivo' : cleaned;
}

function downloadViaAnchor(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/**
 * Guarda bytes en disco. Devuelve true si se guardó y false si la persona canceló el diálogo.
 * @param {string} suggestedName
 * @param {Uint8Array} bytes
 * @param {string} [mime]
 * @returns {Promise<boolean>}
 */
export async function saveBytes(suggestedName, bytes, mime = 'application/octet-stream') {
  if (!(bytes instanceof Uint8Array)) {
    throw new IoError('file_input', 'Los datos para guardar deben ser un Uint8Array.');
  }
  const name = safeFileName(suggestedName);
  const blob = new Blob([bytes], { type: mime });

  if (typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function') {
    try {
      const dot = name.lastIndexOf('.');
      const options = { suggestedName: name };
      if (dot > 0 && dot < name.length - 1) {
        options.types = [{ description: `Archivo ${name.slice(dot)}`, accept: { [mime]: [name.slice(dot)] } }];
      }
      const handle = await window.showSaveFilePicker(options);
      const writable = await handle.createWritable();
      try {
        await writable.write(blob);
        await writable.close();
      } catch (e) {
        try {
          await writable.abort();
        } catch (_ignored) {
          // nada que hacer
        }
        throw e;
      }
      return true;
    } catch (e) {
      if (e && e.name === 'AbortError') return false;
      // Cualquier otro fallo del selector: se cae a la descarga normal.
    }
  }
  downloadViaAnchor(name, blob);
  return true;
}

/**
 * Lee un File comprobando su tamaño antes de reservar memoria.
 * @param {File} file
 * @param {number} maxBytes
 * @returns {Promise<ArrayBuffer>}
 */
export async function readFile(file, maxBytes) {
  if (file === null || typeof file !== 'object' || typeof file.size !== 'number' || typeof file.arrayBuffer !== 'function') {
    throw new IoError('file_input', 'No se pudo leer el fichero.');
  }
  if (!Number.isFinite(maxBytes) || maxBytes < 0) {
    throw new IoError('file_input', 'Falta el tamaño máximo permitido para el fichero.');
  }
  if (file.size > maxBytes) {
    throw new IoError('file_too_large', `El fichero pesa ${file.size} bytes y el máximo permitido es ${maxBytes}.`);
  }
  const buffer = await file.arrayBuffer();
  if (buffer.byteLength > maxBytes) {
    throw new IoError('file_too_large', `El fichero pesa ${buffer.byteLength} bytes y el máximo permitido es ${maxBytes}.`);
  }
  return buffer;
}

/**
 * @param {string|number} customerId solo dígitos
 * @returns {{paint: string, spec: string}}
 */
export function exportNames(customerId) {
  const id = typeof customerId === 'number' ? String(customerId) : customerId;
  if (typeof id !== 'string' || !/^[0-9]{1,12}$/.test(id)) {
    throw new IoError('file_name', 'El identificador de cliente debe tener solo dígitos (hasta 12).');
  }
  return { paint: `car_${id}.tga`, spec: `car_spec_${id}.tga` };
}
