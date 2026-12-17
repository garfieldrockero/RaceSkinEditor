// Diseños propios del usuario en IndexedDB. Base de datos `skins-designs` con un almacén
// `designs` y keyPath 'id'. Cada registro:
// { id, car, name, kind, blob, savedAt }, con id = `<car>:<n>`.
// Al leer se valida cada registro; si algo está mal, se aparta a `<id>:corrupto:<savedAt>` y se
// borra de `id` (como en model-store.js). Máximo 20 diseños por coche.

import { IoError } from './errors.js';

const DB_VERSION = 1;
const STORE_NAME = 'designs';
const CAR_RE = /^[a-z0-9_-]{1,40}$/;
const ID_RE = /^([a-z0-9_-]{1,40}):([0-9]{1,9})$/;
const MAX_NAME = 80;
const MAX_BLOB_BYTES = 32 * 1024 * 1024;
const MAX_DESIGNS_PER_CAR = 20;
const MAX_CORRUPT_COPIES = 3;
const QUARANTINE_MARK = ':corrupto:';
const KINDS = new Set(['recolor', 'fixed']);
const UNAVAILABLE_MESSAGE = 'Este navegador no deja guardar los diseños propios: no se podrán conservar.';

function storeError(message, cause) {
  const text = cause && cause.message ? `${message} (${cause.message})` : message;
  return new IoError('design_store_error', text);
}

function unavailable(message, cause) {
  const text = cause && cause.message ? `${message} (${cause.message})` : message;
  return new IoError('design_store_unavailable', text);
}

function validateCar(car) {
  if (typeof car !== 'string' || !CAR_RE.test(car)) {
    throw storeError('El identificador del coche debe cumplir ^[a-z0-9_-]{1,40}$.');
  }
  return car;
}

function validateId(id, car) {
  if (typeof id !== 'string') {
    throw storeError('El identificador del diseño debe ser de la forma <coche>:<número>.');
  }
  const match = ID_RE.exec(id);
  if (!match) {
    throw storeError('El identificador del diseño debe ser de la forma <coche>:<número>.');
  }
  if (car !== undefined && match[1] !== car) {
    throw storeError('El identificador del diseño no corresponde a ese coche.');
  }
  return id;
}

/** Valida un registro y devuelve una copia con solo las claves conocidas. */
function validateRecord(record, expectedId) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw storeError('El registro del diseño no es un objeto.');
  }
  const id = validateId(record.id);
  if (expectedId !== undefined && id !== expectedId) {
    throw storeError('El identificador del registro no coincide con el solicitado.');
  }
  const car = validateCar(record.car);
  const idCar = ID_RE.exec(id)[1];
  if (idCar !== car) {
    throw storeError('El identificador del diseño no corresponde a su coche.');
  }
  if (typeof record.name !== 'string' || record.name.length < 1 || record.name.length > MAX_NAME) {
    throw storeError(`El nombre del diseño debe ser un texto de 1 a ${MAX_NAME} caracteres.`);
  }
  if (typeof record.kind !== 'string' || !KINDS.has(record.kind)) {
    throw storeError('El tipo de diseño debe ser «recolor» o «fixed».');
  }
  const blob = record.blob;
  if (!(blob instanceof Blob)) {
    throw storeError('El contenido del diseño debe ser un Blob PNG.');
  }
  if (blob.type !== 'image/png') {
    throw storeError('El contenido del diseño debe ser un PNG.');
  }
  if (blob.size < 1 || blob.size > MAX_BLOB_BYTES) {
    throw storeError(`El PNG del diseño debe ocupar entre 1 byte y ${MAX_BLOB_BYTES} bytes.`);
  }
  if (typeof record.savedAt !== 'number' || !Number.isFinite(record.savedAt)) {
    throw storeError('La fecha del diseño debe ser un número finito.');
  }
  return {
    id,
    car,
    name: record.name,
    kind: record.kind,
    blob,
    savedAt: record.savedAt,
  };
}

function isQuarantineId(id) {
  return typeof id === 'string' && id.includes(QUARANTINE_MARK);
}

function openDatabase(dbName) {
  return new Promise((resolve, reject) => {
    const idb = globalThis.indexedDB;
    if (!idb || typeof idb.open !== 'function') {
      reject(new IoError('design_store_unavailable', UNAVAILABLE_MESSAGE));
      return;
    }
    let request;
    try {
      request = idb.open(dbName, DB_VERSION);
    } catch (error) {
      reject(unavailable(UNAVAILABLE_MESSAGE, error));
      return;
    }
    let settled = false;
    const fail = (cause) => {
      if (settled) return;
      settled = true;
      reject(unavailable(UNAVAILABLE_MESSAGE, cause));
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onblocked = () => fail();
    request.onerror = () => fail(request.error);
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      resolve(request.result);
    };
  });
}

function withStore(db, mode, body) {
  return new Promise((resolve, reject) => {
    let tx;
    try {
      tx = db.transaction(STORE_NAME, mode);
    } catch (error) {
      reject(storeError('No se pudo acceder al almacén de los diseños propios.', error));
      return;
    }
    let result;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error instanceof IoError
        ? error
        : storeError('No se pudo acceder al almacén de los diseños propios.', error));
    };
    tx.oncomplete = () => finish(result);
    tx.onabort = () => fail(tx.error);
    tx.onerror = () => { /* el fallo llega también por onabort */ };
    const abort = (error) => {
      fail(error);
      try {
        tx.abort();
      } catch (_error) {
        // la transacción ya estaba terminada
      }
    };
    try {
      body(tx.objectStore(STORE_NAME), (value) => { result = value; }, abort);
    } catch (error) {
      abort(error);
    }
  });
}

function readAllEntries(db) {
  return withStore(db, 'readonly', (store, setResult) => {
    const entries = [];
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        setResult(entries);
        return;
      }
      entries.push({ key: cursor.primaryKey, value: cursor.value });
      cursor.continue();
    };
  });
}

function stampOf(record) {
  if (record !== null && typeof record === 'object' && typeof record.savedAt === 'number'
      && Number.isFinite(record.savedAt)) {
    return record.savedAt;
  }
  return Date.now();
}

/**
 * Copia el registro dañado a `<id>:corrupto:<savedAt>`, lo borra del id original y deja como mucho
 * 3 copias apartadas por diseño (borra las más viejas).
 */
function quarantineRecord(db, record, sourceKey, fallbackCar) {
  let base;
  if (typeof sourceKey === 'string' && sourceKey.length > 0) base = sourceKey;
  else if (record !== null && typeof record === 'object' && typeof record.id === 'string' && record.id.length > 0) {
    base = record.id;
  } else {
    base = `${fallbackCar}:roto`;
  }
  const copyId = `${base}${QUARANTINE_MARK}${stampOf(record)}`;
  const copy = record !== null && typeof record === 'object' && !Array.isArray(record)
    ? { ...record, id: copyId }
    : { id: copyId, value: record };
  const prefix = `${base}${QUARANTINE_MARK}`;
  return withStore(db, 'readwrite', (store) => {
    store.put(copy);
    store.delete(sourceKey === undefined ? base : sourceKey);
    const request = store.getAllKeys();
    request.onsuccess = () => {
      const existing = [];
      for (const candidate of request.result) {
        if (typeof candidate !== 'string' || !candidate.startsWith(prefix) || candidate === copyId) continue;
        const stamp = Number(candidate.slice(prefix.length));
        existing.push({ id: candidate, stamp: Number.isFinite(stamp) ? stamp : -Infinity });
      }
      existing.sort((a, b) => a.stamp - b.stamp);
      while (existing.length > MAX_CORRUPT_COPIES - 1) {
        const oldest = existing.shift();
        store.delete(oldest.id);
      }
    };
  });
}

async function listDesigns(db, car) {
  validateCar(car);
  const entries = await readAllEntries(db);
  const relevant = [];
  for (const entry of entries) {
    const { key, value } = entry;
    if (isQuarantineId(key)) continue;
    if (value !== null && typeof value === 'object' && isQuarantineId(value.id)) continue;
    const keyPrefix = typeof key === 'string' && key.startsWith(`${car}:`);
    const carMatches = value !== null && typeof value === 'object' && value.car === car;
    const valueIdPrefix = value !== null && typeof value === 'object' && typeof value.id === 'string'
      && value.id.startsWith(`${car}:`);
    if (keyPrefix || carMatches || valueIdPrefix) relevant.push(entry);
  }
  const clean = [];
  let corrupt = false;
  for (const entry of relevant) {
    try {
      clean.push(validateRecord(entry.value, typeof entry.key === 'string' ? entry.key : undefined));
    } catch (_error) {
      corrupt = true;
      await quarantineRecord(db, entry.value, entry.key, car);
    }
  }
  if (corrupt) {
    throw new IoError(
      'design_corrupt',
      'Uno de los diseños propios guardados estaba dañado y se ha apartado. Vuelve a importarlo.',
    );
  }
  clean.sort((a, b) => (b.savedAt - a.savedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return clean;
}

async function putRecord(db, input) {
  const record = validateRecord(input);
  await withStore(db, 'readwrite', (store, _setResult, abort) => {
    const request = store.getAll();
    request.onsuccess = () => {
      let count = 0;
      for (const existing of request.result) {
        if (existing === null || typeof existing !== 'object') continue;
        if (typeof existing.id !== 'string' || isQuarantineId(existing.id)) continue;
        if (existing.id === record.id) continue;
        if (existing.car === record.car || existing.id.startsWith(`${record.car}:`)) count += 1;
      }
      if (count >= MAX_DESIGNS_PER_CAR) {
        abort(new IoError(
          'design_limit',
          `Solo se pueden guardar ${MAX_DESIGNS_PER_CAR} diseños propios por coche. Borra uno antes de añadir otro.`,
        ));
        return;
      }
      store.put(record);
    };
  });
}

async function removeRecord(db, id) {
  validateId(id);
  await withStore(db, 'readwrite', (store) => {
    store.delete(id);
  });
}

/**
 * Abre el almacén de diseños propios del usuario.
 * @param {{ dbName?: string }} [options]
 */
export async function openDesignStore({ dbName = 'skins-designs' } = {}) {
  if (typeof dbName !== 'string' || dbName.length === 0) {
    throw storeError('El nombre de la base de datos de los diseños propios no es válido.');
  }
  const db = await openDatabase(dbName);
  return {
    list: (car) => listDesigns(db, car),
    put: (record) => putRecord(db, record),
    remove: (id) => removeRecord(db, id),
    close: () => db.close(),
  };
}
