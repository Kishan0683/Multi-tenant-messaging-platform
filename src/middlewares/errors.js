import { isQueryReadTimeout } from '../config/database.js';
import { databaseUnavailable, HttpError } from '../errors/http-error.js';

const bodyErrors = {
  'entity.too.large': [
    413,
    'PAYLOAD_TOO_LARGE',
    'JSON body exceeds the allowed size',
  ],
  'entity.parse.failed': [400, 'MALFORMED_JSON', 'Malformed JSON body'],
  'request.aborted': [400, 'BAD_REQUEST', 'Request was aborted'],
  'request.size.invalid': [400, 'BAD_REQUEST', 'Request size is invalid'],
  'encoding.unsupported': [
    415,
    'UNSUPPORTED_MEDIA_TYPE',
    'Unsupported body encoding',
  ],
  'charset.unsupported': [
    415,
    'UNSUPPORTED_MEDIA_TYPE',
    'Unsupported body charset',
  ],
};

const databaseFailureCodes = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  '53300',
  '57P01',
  '57P02',
  '57P03',
  '57014',
]);

function isDatabaseUnavailable(error) {
  return (
    databaseFailureCodes.has(error.code) ||
    isQueryReadTimeout(error) ||
    (error.code === 'ENOENT' && error.syscall === 'connect') ||
    /^08[A-Z0-9]{3}$/.test(error.code ?? '') ||
    [
      'timeout exceeded when trying to connect',
      'Connection terminated unexpectedly',
      'Connection terminated due to connection timeout',
      'Connection terminated',
    ].includes(error.message)
  );
}

export function errorResponse(error, _req, res, next) {
  if (res.headersSent) return next(error);
  let httpError = error;
  if (!(error instanceof HttpError)) {
    if (Object.hasOwn(bodyErrors, error.type))
      httpError = new HttpError(...bodyErrors[error.type]);
    else if (error instanceof URIError)
      httpError = new HttpError(400, 'BAD_REQUEST', 'Invalid URL encoding');
    else if (isDatabaseUnavailable(error)) httpError = databaseUnavailable();
    else
      httpError = new HttpError(
        500,
        'INTERNAL_ERROR',
        'Unexpected internal error',
      );
  }
  if (httpError.status >= 500) {
    const systemCode = /^[A-Z0-9_]+$/.test(error.code ?? '')
      ? error.code
      : undefined;
    res.locals.logger.error(
      { failure: httpError.code, systemCode },
      'Request failed',
    );
  }
  const { status, code, message, details } = httpError;
  res
    .status(status)
    .json({ success: false, error: { code, message, details } });
}
