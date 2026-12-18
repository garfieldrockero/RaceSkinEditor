// Textos de la ayuda: tutorial, tooltips, línea de ayuda de la barra de estado y «?».

export const TOUR = [
  { id: 'car', title: 'Empieza por el coche', signal: 'car',
    text: 'Ahora pintas el {car}. Para cambiar de coche, pulsa aquí. Cada coche guarda su propio diseño.' },
  { id: 'design', title: 'Elige un diseño y sus colores', signal: 'design',
    text: 'Pulsa un diseño para ponerlo en el coche. Abajo cambias sus colores. Cada cosa que añadas es una capa: las ves en la pestaña «Capas».' },
  { id: 'view', title: 'Míralo en 3D', signal: null,
    text: 'Arrastra para girar el coche y usa la rueda para acercarte. En 3D solo salen algunas piezas. Las zonas rayadas de la plantilla no se ven en 3D, pero lo que caiga en una pieza del coche sí sale en el simulador.' },
  { id: 'logo', title: 'Pon tu logo', signal: 'logo',
    text: 'Pulsa «Logo» y elige una imagen PNG, JPG o SVG. Después haz clic donde la quieras, en la plantilla o en el coche. Para moverla o cambiar su tamaño, arrástrala. Si te equivocas, Ctrl+Z.' },
  { id: 'number', title: 'Pon tu dorsal', signal: 'number',
    text: 'Pulsa «Número» y escribe de una a tres cifras. Luego eliges en qué huecos del coche va.' },
  { id: 'finish', title: 'Elige cómo brilla', signal: 'finish',
    text: 'Pulsa el botón «Acabado» de arriba, junto a «Pintura», y luego uno de los acabados: brillo, mate, metalizado o cromo. Cambia los reflejos, no los colores.' },
  { id: 'export', title: 'Llévalo al simulador', signal: 'export',
    text: 'Pulsa «Exportar», escribe tu ID de cliente y descarga los dos ficheros. La ventana te dice en qué carpeta copiarlos. Guarda también el proyecto para seguir otro día. Para repetir este tutorial, usa el botón «?» de arriba.' },
];

export const TOUR_UI = {
  step: (n, total) => `Paso ${n} de ${total}`,
  done: 'Hecho',
  skip: 'Saltar tutorial',
  back: 'Atrás',
  next: 'Siguiente',
  finish: 'Terminar',
  goto: 'Ir al control',
  closed: 'Tutorial cerrado. Puedes volver a verlo en «Ayuda».',
};

// Tooltips. Clave = data-tool, o el nombre que da main.js al botón.
export const TOOLTIPS = {
  select: { title: 'Seleccionar y transformar', key: 'V', text: 'Mueve, agranda o gira logos, textos y formas.' },
  pan: { title: 'Mover la vista', key: 'H', text: 'Arrastra para desplazar la plantilla.' },
  brush: { title: 'Pincel', key: 'B', text: 'Pinta a mano en la plantilla o sobre el coche.' },
  eraser: { title: 'Borrador', key: 'E', text: 'Borra lo que pintaste con el pincel.' },
  eyedropper: { title: 'Cuentagotas', key: 'I', text: 'Copia un color de la plantilla o del coche.' },
  symmetry: { title: 'Simetría', key: 'S', text: 'Repite la capa o el trazo en el otro lado del coche.' },
  symmetryOff: { title: 'Simetría', key: 'S', text: 'Primero elige una capa sin candado, el pincel o el borrador.' },
  logo: { title: 'Añadir logo', key: 'L', text: 'Pon una imagen PNG, JPG o SVG donde quieras.' },
  decals: { title: 'Añadir decals', text: 'Gráficos, banderas y formas de la librería, listos para recolorear.' },
  number: { title: 'Añadir número', key: 'N', text: 'Pon tu dorsal en los huecos del coche.' },
  text: { title: 'Añadir texto', key: 'T', text: 'Escribe un texto y colócalo donde quieras.' },
  rect: { title: 'Añadir rectángulo', key: 'R', text: 'Aparece en el centro; después lo mueves.' },
  ellipse: { title: 'Añadir elipse', key: 'O', text: 'Aparece en el centro; después la mueves.' },
  gradient: { title: 'Añadir degradado', key: 'G', text: 'Un paso suave de un color a otro por todo el coche.' },

  car: { title: 'Cambiar de coche', text: 'Cada coche guarda su propio diseño.' },
  undo: { title: 'Deshacer', key: 'Ctrl+Z' },
  redo: { title: 'Rehacer', key: 'Ctrl+Mayús+Z' },
  import: { title: 'Importar', text: 'Trae un TGA, una imagen o un proyecto.' },
  new: { title: 'Nuevo proyecto', text: 'Empezar un diseño nuevo en este coche' },
  open: { title: 'Abrir proyecto', text: 'Sigue un diseño que guardaste en un fichero.' },
  save: { title: 'Guardar proyecto', key: 'Ctrl+S', text: 'Guarda el diseño en un fichero para seguir otro día.' },
  help: { title: 'Ayuda', text: 'Tutorial y atajos de teclado.' },
  export: { title: 'Exportar', text: 'Crea los ficheros para el simulador o Trading Paints.' },
  exportDecal: {
    title: 'Capa decal',
    text: 'Los logos, textos y el dorsal salen en un fichero aparte (decal) y la pintura sale sin ellos. En el simulador se ven al activar las pegatinas personalizadas; en Trading Paints se sube en "Decal layer".',
  },
  templateDownload: {
    title: 'Descargar plantilla',
    text: 'ZIP con la plantilla para dibujar, las zonas pintables, un ejemplo de colores y las instrucciones.',
  },
  designImport: {
    title: 'Importar diseño propio',
    text: 'Elige un PNG o JPG cuadrado hecho sobre la plantilla. Se guarda en este navegador.',
  },
  designDelete: {
    title: 'Borrar diseño propio',
    text: 'Lo quita de tus diseños guardados en este navegador.',
  },

  view3d: { title: 'Solo 3D', key: '1' },
  view2d: { title: 'Solo plantilla', key: '2' },
  viewSplit: { title: 'Vista dividida', key: '3' },
  model: { title: 'Modelo 3D', text: 'Importa o cambia el modelo 3D de este coche.' },
  guides: { title: 'Guías', text: 'Dibujos de ayuda sobre la plantilla.' },

  add: { title: 'Añadir capa', text: 'Color, forma, degradado, franjas, texto o imagen.' },
  duplicate: { title: 'Duplicar capa', key: 'Ctrl+D' },
  up: { title: 'Subir capa', text: 'La pone por encima de la siguiente.' },
  down: { title: 'Bajar capa', text: 'La pone por debajo de la anterior.' },
  delete: { title: 'Eliminar capa', key: 'Supr' },
  aspectLock: {
    title: 'Mantener proporción',
    text: 'Mantener proporción al cambiar el tamaño (Mayús lo invierte al arrastrar)',
  },
  flipX: {
    title: 'Voltear horizontal',
    text: 'Refleja la capa de izquierda a derecha sobre su propio centro.',
  },
  flipY: {
    title: 'Voltear vertical',
    text: 'Refleja la capa de arriba abajo sobre su propio centro.',
  },
  tint: {
    title: 'Cambiar color',
    text: 'Pinta todo el logo de un solo color, respetando su forma. Funciona mejor con logos de fondo transparente.',
  },
  mirrorMode: {
    title: 'Copia simétrica',
    text: 'Legible: la copia se lee bien (textos, dorsal, logos). Espejo: la copia es el reflejo exacto (dibujos simétricos)',
  },
  stickerPlate: {
    title: 'Placa de fondo',
    text: 'Pone un rectángulo de color detrás del texto, como una pegatina.',
  },
  stickerOutline: {
    title: 'Contorno',
    text: 'Rodea las letras con un borde de otro color para que se lean mejor.',
  },
  stickerCutBorder: {
    title: 'Borde recortado',
    text: 'Añade una silueta gruesa alrededor del texto y de la placa, como un vinilo recortado.',
  },
  stickerShadow: {
    title: 'Sombra',
    text: 'Sombra del texto y de la placa, con desenfoque y desplazamiento.',
  },
};

export const HINTS = {
  select: 'Haz clic en una capa; arrastra el fondo. Se alinea con el centro y otras capas; Alt libre.',
  selectBox: 'Arrastra para mover, una esquina para el tamaño o el asa para girar. Mayús lo ajusta.',
  selectLocked: 'Capa bloqueada. Quítale el candado en «Capas» para cambiarla.',
  selectHidden: 'Capa oculta. Pulsa su ojo en «Capas» para verla.',
  selectWhole: 'Esta capa cubre toda la plantilla. Cambia sus colores en el panel derecho.',
  selectRaster: 'Capa pintada a mano. Para seguir pintando en ella, usa el Pincel (B).',
  pan: 'Mover la vista: arrastra la plantilla. La rueda acerca y aleja.',
  brush: 'Pincel: arrastra para pintar. Mayús + clic: línea recta. Fuera del coche, arrastra para girarlo.',
  brushFinish: 'Pincel de acabado: elige el acabado en el panel derecho y pinta donde lo quieras.',
  eraser: 'Borrador: arrastra para borrar lo pintado. Mayús + clic en la plantilla: línea recta.',
  eraserNoLayer: 'Borrador: antes elige en «Capas» una capa pintada con el pincel.',
  eyedropper: 'Cuentagotas: haz clic en la plantilla o en el coche para copiar ese color.',
};

export const HELP = {
  finishTitle: 'Qué hace cada acabado',
  finishLabel: 'Ayuda sobre los acabados',
  finish: [
    'Brillo: como una pintura normal, refleja bien.',
    'Satinado: refleja un poco.',
    'Mate: sin reflejos.',
    'Metalizado: reflejos de metal.',
    'Cromo: como un espejo.',
    'Si hay una capa elegida, cambia esa capa. Si no hay ninguna, cambia todo el coche.',
  ],
};
