import pino from 'pino';

export function createLogger(level = 'info') {
  return pino({
    level,
    redact: {
      paths: [
        'authorization',
        'databaseUrl',
        'recipient',
        'to',
        'text',
        'body',
        'req.headers',
        'req.body',
      ],
      remove: true,
    },
  });
}
