export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (msg = 'Ungültige Eingabe.', details) => new HttpError(400, msg, details);
export const forbidden = (msg = 'Keine Berechtigung.') => new HttpError(403, msg);
export const notFound = (msg = 'Nicht gefunden.') => new HttpError(404, msg);
export const conflict = (msg = 'Plan wurde zwischenzeitlich geändert. Bitte neu laden.') => new HttpError(409, msg);
