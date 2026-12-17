# RaceSkinEditor

Race Skin Editor es un editor web de skins para el simulador. Pintas la plantilla y ves el resultado al momento sobre el modelo 3D del coche.
Exporta los ficheros listos para el simulador o para subirlos a Trading Paints.

Web publicada: <https://garfieldrockero.github.io/RaceSkinEditor/>

No necesitas instalar nada: se abre en el navegador y todo ocurre en tu equipo.

## Coches disponibles

| Coche | Carpeta de pintura del simulador |
|---|---|
| Formula Vee | `formulavee` |
| Toyota GR86 | `toyotagr86` |
| Mazda MX-5 2016 | `mx5 mx52016` |
| BMW M2 G87 | `bmwm2g87` |
| Porsche 992.2 Cup | `porsche9922cup` |

## Cómo se usa

1. **Elige el coche.** La plantilla 2D y, si has importado el modelo (ver más abajo), la vista 3D se cargan al
   momento.
2. **Empieza por la galería.** Elige un diseño y unos colores de partida; después lo cambias todo lo que quieras.
3. **Trabaja con capas.** Añade logos, el dorsal, texto, formas y pincel. Cada capa se puede mover, ocultar, reordenar
   y borrar, y hay simetría para pintar los dos costados a la vez. También puedes pintar directamente sobre el coche
   en 3D.
4. **Elige el acabado.** Brillo, mate o cromo (es el mapa de brillo, el `spec`, que el simulador usa para el barniz y el
   metal).
5. **Exporta.** El botón de exportar genera:
   - `car_<id>.tga`: la pintura;
   - `car_spec_<id>.tga`: el brillo y el metal;
   - `car_num_<id>.tga`: solo si marcas que tu skin ya lleva el número, para que el simulador no ponga el suyo.
6. **Cópialos a la carpeta de pintura**: `Documentos\iRacing\paint\<carpeta del coche>\` (la carpeta de cada coche
   está en la tabla de arriba). Dentro del simulador, recarga la skin o reinicia la sesión para verla.
7. **Trading Paints.** Para que otros pilotos vean tu skin, sube los mismos ficheros a Trading Paints.

Además puedes guardar y abrir tu proyecto (conserva las capas), importar un TGA o un ZIP, y el editor se autoguarda
en tu navegador.

## El modelo 3D

El modelo del coche es contenido del simulador y **no viene incluido** en este repositorio. Sin modelo, el editor
funciona igual con la plantilla 2D; el 3D es un extra.

**Importarlo en la web.** Desde el editor, importa tu modelo en formato `.glb`, `.gltf` u `.obj`. Queda guardado en
tu navegador (no se sube a ningún sitio), así que solo lo haces una vez por coche.

**Sacarlo de tu instalación del simulador.** El repositorio incluye `tools/datdec.py`, un lector propio de los ficheros
`.dat` del simulador. Solo necesita Python 3 (nada que instalar). Resumen de su ayuda (`python3 -I tools/datdec.py
--help`):

- `info`: resumen de un `.dat`.
- `verify`: recorre y valida todo el contenedor.
- `car <id> -o web/models`: genera el modelo web de un coche (GLB más `index.json`).
- `textures`: convierte a PNG las texturas fijas del coche.

Ten en cuenta que `car` busca el `.dat` dentro de ZIP llamados `drive-download-*.zip` en la carpeta desde la que lo
lanzas, y que la carrocería central va cifrada y necesita `--keys` o `--key`. Es una herramienta para usuarios
avanzados: si te cuesta, usa el modelo que ya tengas en `.glb`, `.gltf` u `.obj`.

Para ajustar el modelo a la plantilla existe también `tools/parts_map.py` (`python3 -I tools/parts_map.py
model.glb -o parts.json`), que genera el mapa de piezas.

## Privacidad y seguridad

- Todo ocurre en tu navegador: sin servidor propio, sin cuentas y sin telemetría. La web no usa la red al
  ejecutarse.
- Política de seguridad de contenido (CSP) estricta, sin código ni estilos en línea, y sin `innerHTML` ni `eval`.
  Los ficheros que abres (logos SVG, TGA, proyectos) se validan antes de usarse, de modo que uno malicioso no puede
  ejecutar código ni sacar datos.
- Sin dependencias: la única biblioteca externa es Three.js r187, copiada sin modificar y verificada por sha256
  (detalles en `web/js/vendor/three/VENDOR.md`). No hay npm ni CDN.

## Para desarrollar

No hace falta compilar nada: son módulos ES sin build.

```
python3 -I tools/serve.py
```

Sirve `web/` en <http://localhost:8092/>. Abre `http://localhost:8092/tests.html` para ver las pruebas del
navegador. Las pruebas de las herramientas en Python se lanzan con `python3 -I -m unittest discover tests`.

## Licencias

- El código de este repositorio va bajo **GPL-3.0** (ver `LICENSE`).
- Three.js va bajo licencia MIT.
- Las plantillas de `web/templates/` salen de las plantillas oficiales gratuitas del simulador y su contenido es
  de su dueño.

## Aviso

Proyecto no oficial, sin relación con ningún simulador ni con Trading Paints. Las marcas y los
nombres de coches pertenecen a sus dueños.
