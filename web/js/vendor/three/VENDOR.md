# Three.js vendorizado

- Versión: **r187** (`package.json` 0.187.0), licencia MIT (`LICENSE`).
- Origen: ZIP «Source code» de la release oficial de GitHub, descargado por la persona: `three.js-r187.zip`.
  - sha256 del ZIP: `43c141f4179f1d7b6aad9940ec949f139274b100992ce7bf6e0ed8cbdfb8f509`.
  - Commit en el comentario del ZIP (`git archive`): `7e89746a687bb88271253698fa108b1dd59825d0`.
  - **Contrastado el 15-12-2026** con `git ls-remote https://github.com/mrdoob/three.js 'refs/tags/r187^{}'`, que da
    ese mismo commit (objeto del tag anotado: `456a78fd22f4ce11d929fd62c8579b83be06008a`).
- Sin npm ni CDN. Solo se extrajeron estos ficheros, sin minificar y con sus rutas relativas.
- Auditados dos veces el 15-12-2026 por `revisor-seguridad` (Sonnet), la segunda con la skill `security-audit`, y
  comprobados por Claude.
  - También se comparó `build/` con `src/` del ZIP: solo hay residuos de rollup, sin código inyectado.
  - Veredicto: **APTO**, con la CSP del proyecto sin relajar.
  - No usan `eval`, `Function`, `import()` dinámico, workers, `WebSocket`, `sendBeacon`, `postMessage`, `innerHTML` ni
    almacenamiento.
  - `fetch` solo se usa en `FileLoader` e `ImageBitmapLoader`, con URLs que pasa la aplicación.
- **No se modifican a mano.** Para actualizar se repite el proceso con una release nueva: extraer, auditar y anotar.

| Fichero | sha256 |
|---|---|
| build/three.core.js | `613e370f76638fdef83926642bf256dc9615684922de1ce1f63a8583e5d78578` |
| build/three.module.js | `104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341` |
| examples/jsm/controls/OrbitControls.js | `e7fca2fe9e7670a828af9b28084669a5909445b7f36f1f26cee9bf8f2961c32c` |
| examples/jsm/environments/RoomEnvironment.js | `55f466192cc84298755a424c5e040345006b2ee1455589b3b54126c2ea4123f4` |
| examples/jsm/loaders/GLTFLoader.js | `532ac726e120039acbcd6cf54328c57acbf7b438176afaa6951257126d11bff1` |
| examples/jsm/loaders/OBJLoader.js | `355484026ac163fdeceececaa943b0473a2e169444015cd2209cc7d27b5b894d` |
| examples/jsm/utils/BufferGeometryUtils.js | `7bda2a8ba836b2bcf67cb938d4b9e1bb5d1b1bc616817103ed858c0b58296ce7` |
| examples/jsm/utils/SkeletonUtils.js | `b1632a703206c3d830de9fcbe515696770d04b71a15ee6b50afa6d2c3298c86f` |
| LICENSE | `8b378ebe60e2fe500158cb0ac71cb5e8b7d92953c2abcc63a0eb90499653b5bc` |

Cómo se usa (requisitos que salen de la auditoría):

- Importmap, el único script en línea, cuyo hash va en `script-src`:
  `{"imports":{"three":"/js/vendor/three/build/three.module.js"}}`.
- El GLB lleva el buffer en el chunk BIN, sin imágenes embebidas ni URIs `data:`/`blob:`: así `connect-src 'self'`
  no se relaja.
- Las texturas son `CanvasTexture` de la página.
- Firefox 98 o posterior y Chrome usan `ImageBitmapLoader` (`fetch`), así que una imagen embebida en el GLB no
  cargaría con `connect-src 'self'`. Es una razón más para el GLB sin imágenes, y hay que comprobarlo con un test.
- No se llama a `setDRACOLoader`, `setKTX2Loader`, `setMeshoptDecoder` ni `listenToKeyEvents`.
  - `listenToKeyEvents` captura las flechas con `preventDefault` y chocaría con los atajos.
  - El `keydown` por defecto de `OrbitControls` es pasivo y solo mira la tecla Control: no interfiere.
- Los modelos que importa el usuario (desde el 17-12-2026) pasan antes por `web/js/io/model-file.js`, porque
  `GLTFLoader` reserva memoria según el `count` del JSON, sin tope, y `OBJLoader` amplía las caras en abanico:
  - GLB y glTF: `sanitizeGlb` acota accessors, nodos y materiales, y quita imágenes, texturas y extensiones;
  - OBJ: se pre-escanea en bytes (líneas, vértices, triángulos, `usemtl`) antes de `OBJLoader.parse`;
  - solo se llama a `parse`, nunca a `load`, con datos del usuario.
- `OBJLoader.js` se añadió el 17-12-2026 desde el mismo ZIP, idéntico byte a byte. Lo auditó `revisor-seguridad`
  (Sonnet) ese día, en `revisiones/r-modelo-seg.md`: **APTO**, siempre que solo se use `parse` y con el
  pre-escaneo previo.
- Los nombres de nodo y material solo llegan a la interfaz con `textContent`, y se guardan en `Map`, no como claves
  de un `{}`.
- Al pintar sobre el 3D, `controls.enabled = false`, porque los dos usan `pointerdown` en el mismo canvas.
