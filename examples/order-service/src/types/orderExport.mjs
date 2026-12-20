export const EXPORT_ERRORS = Object.freeze({
  EXPORT_FAILED: 'EXPORT_FAILED',
  FORBIDDEN: 'FORBIDDEN',
});

export const EXPORT_COLUMNS = Object.freeze(['id', 'customer', 'amount', 'status', 'createdAt']);

export class ExportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ExportError';
    this.code = code;
  }
}
