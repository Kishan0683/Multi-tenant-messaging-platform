import 'dotenv/config';
import { z } from 'zod';

export const databaseUrl = z
  .url({ protocol: /^postgres(?:ql)?$/ })
  .refine((value) => {
    const url = URL.parse(value);
    if (!url) return false;
    const hasHost =
      url.hostname || url.searchParams.get('host')?.startsWith('/');
    return Boolean(
      hasHost && url.pathname.startsWith('/') && url.pathname.length > 1,
    );
  }, 'Use an explicit PostgreSQL host or socket and database');

export function readConfig(env = process.env) {
  return z
    .object({
      DATABASE_URL: databaseUrl,
      BIND_HOST: z.ipv4().or(z.ipv6()).default('127.0.0.1'),
      PORT: z.coerce.number().int().min(1).max(65535),
      CURSOR_SECRET: z.string().min(32),
      LOG_LEVEL: z
        .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
        .default('info'),
    })
    .parse(env);
}
