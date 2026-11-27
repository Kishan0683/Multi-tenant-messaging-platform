export class HttpError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const messageNotFound = () =>
  new HttpError(404, 'MESSAGE_NOT_FOUND', 'Message not found');
export const databaseUnavailable = () =>
  new HttpError(503, 'DATABASE_UNAVAILABLE', 'Database unavailable');
