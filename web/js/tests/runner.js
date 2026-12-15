// Mini ejecutor de pruebas para el navegador, sin dependencias.
// Los ficheros *.test.js llaman a test(nombre, fn); al cargarse la página (evento load) se ejecutan todos
// y el resultado se pinta con textContent. Para la automatización queda en window.__testResults.

const tests = [];

export function test(name, fn) {
  tests.push({ name, fn });
}

function fmt(value) {
  let text;
  try {
    if (ArrayBuffer.isView(value)) {
      const head = Array.from(value.subarray ? value.subarray(0, 32) : []);
      text = `${value.constructor.name}(${value.length})[${head.join(',')}${value.length > 32 ? ',…' : ''}]`;
    } else if (typeof value === 'string') {
      text = JSON.stringify(value);
    } else {
      text = JSON.stringify(value);
      if (text === undefined) text = String(value);
    }
  } catch (_e) {
    text = String(value);
  }
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

export function assert(condition, message = 'Aserción fallida') {
  if (!condition) throw new Error(message);
}

export function assertEqual(actual, expected, message = 'Valores distintos') {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: esperado ${fmt(expected)}, recibido ${fmt(actual)}`);
  }
}

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object' &&
      !Array.isArray(a) && !Array.isArray(b) && !ArrayBuffer.isView(a) && !ArrayBuffer.isView(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
  }
  return false;
}

export function assertDeepEqual(actual, expected, message = 'Estructuras distintas') {
  if (!deepEqual(actual, expected)) {
    throw new Error(`${message}: esperado ${fmt(expected)}, recibido ${fmt(actual)}`);
  }
}

function checkError(error, code) {
  if (code !== undefined && (error === null || typeof error !== 'object' || error.code !== code)) {
    const got = error !== null && typeof error === 'object' ? `${error.name}/${error.code}: ${error.message}` : String(error);
    throw new Error(`Se esperaba el código «${code}» y llegó ${got}`);
  }
}

/** Comprueba que fn lanza (opcionalmente con ese `code`). Devuelve el error. */
export function assertThrows(fn, code) {
  let error;
  try {
    fn();
  } catch (e) {
    error = e;
  }
  if (error === undefined) throw new Error('Se esperaba una excepción y no se lanzó ninguna');
  checkError(error, code);
  return error;
}

/** Igual que assertThrows pero para funciones asíncronas. */
export async function assertRejects(fn, code) {
  let error;
  let threw = false;
  try {
    await fn();
  } catch (e) {
    threw = true;
    error = e;
  }
  if (!threw) throw new Error('Se esperaba un rechazo y la promesa se resolvió');
  checkError(error, code);
  return error;
}

function row(text, ok, detail) {
  const li = document.createElement('li');
  li.textContent = text;
  li.style.color = ok ? '#0a7a2f' : '#b00020';
  li.style.fontFamily = 'monospace';
  li.style.margin = '2px 0';
  if (!ok && detail) {
    const pre = document.createElement('pre');
    pre.textContent = detail;
    pre.style.margin = '2px 0 6px 16px';
    pre.style.whiteSpace = 'pre-wrap';
    li.append(pre);
  }
  return li;
}

export async function runAll() {
  const list = document.getElementById('results') ?? document.body.appendChild(document.createElement('ol'));
  const summary = document.getElementById('summary') ?? document.body.insertBefore(document.createElement('p'), list);
  list.replaceChildren();
  let passed = 0;
  let failed = 0;
  const failures = [];
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      list.append(row(`OK  ${t.name}`, true));
    } catch (e) {
      failed++;
      const detail = e instanceof Error ? `${e.message}\n${e.stack ?? ''}` : String(e);
      failures.push(t.name);
      list.append(row(`FALLO  ${t.name}`, false, detail));
    }
  }
  const total = tests.length;
  const ok = failed === 0 && total > 0;
  summary.textContent = ok ? `TODO CORRECTO: ${passed} de ${total} pruebas` : `HAY FALLOS: ${passed} de ${total} correctas, ${failed} con error`;
  summary.style.color = ok ? '#0a7a2f' : '#b00020';
  summary.style.fontWeight = 'bold';
  document.title = ok ? `OK ${passed}/${total}` : `FALLO ${failed}/${total}`;
  document.body.dataset.done = 'true';
  window.__testResults = { done: true, total, passed, failed, failures };
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('load', () => {
    runAll().catch((e) => {
      const summary = document.getElementById('summary');
      if (summary) summary.textContent = `Error del ejecutor: ${e && e.message}`;
      window.__testResults = { done: true, total: tests.length, passed: 0, failed: tests.length, failures: ['runner'] };
    });
  });
}
