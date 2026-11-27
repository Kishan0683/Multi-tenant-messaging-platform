import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

export function requestLogging(logger) {
  return (req, res, next) => {
    const requestId = randomUUID();
    const startedAt = performance.now();
    res.setHeader('x-request-id', requestId);
    res.locals.logger = logger.child({ requestId });

    res.once('close', () => {
      res.locals.logger.info(
        {
          method: req.method,
          route: req.route?.path ?? 'unmatched',
          status: res.headersSent ? res.statusCode : null,
          durationMs: Math.round(performance.now() - startedAt),
          aborted: !res.writableFinished,
          ...res.locals.logFields,
        },
        'HTTP request',
      );
    });
    next();
  };
}
