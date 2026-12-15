// Error común de toda la E/S de ficheros. `code` es estable (para ramificar en código);
// `message` está en castellano y se puede mostrar tal cual en la interfaz.

export class IoError extends Error {
  /**
   * @param {string} code Identificador corto, por ejemplo "tga_truncated".
   * @param {string} message Texto para la persona usuaria, en castellano.
   */
  constructor(code, message) {
    super(message);
    this.name = 'IoError';
    this.code = code;
  }
}
