import { HttpError } from '../errors/http-error.js';
import { tenantIdSchema } from '../validators/requests.js';

export function requireTenant(req, res, next) {
  const tenant = tenantIdSchema.safeParse(req.get('x-tenant-id'));
  if (!tenant.success)
    throw new HttpError(
      401,
      'INVALID_TENANT',
      'A valid x-tenant-id header is required',
    );
  res.locals.tenantId = tenant.data;
  next();
}

export function validate(schemas) {
  return (req, res, next) => {
    const input = {};
    for (const [part, schema] of Object.entries(schemas)) {
      const result = schema.safeParse(req[part]);
      if (!result.success) {
        const details = result.error.issues.map(({ path, code }) => ({
          field: [part, ...path].join('.'),
          code,
        }));
        throw new HttpError(
          400,
          'VALIDATION_ERROR',
          'Invalid request parameters',
          details,
        );
      }
      input[part] = result.data;
    }
    res.locals.input = input;
    next();
  };
}
