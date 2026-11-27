import { expect, it } from 'vitest';
import { databaseUrl, readConfig } from '../../src/config/env.js';

it.each([
  'invalid',
  'postgresql:',
  'postgresql:///',
  'postgresql://localhost',
  'postgresql:///messaging',
])('rejects an implicit database target (%s)', (value) => {
  expect(databaseUrl.safeParse(value).success).toBe(false);
});

it.each([
  'postgresql://localhost:5432/messaging',
  'postgresql:///messaging?host=%2Ftmp',
])('accepts an explicit database target (%s)', (value) => {
  expect(databaseUrl.safeParse(value).success).toBe(true);
});

it('defaults the simulated API to loopback and accepts an explicit container bind', () => {
  const env = {
    PORT: '3000',
    DATABASE_URL: 'postgresql://localhost/messaging',
    CURSOR_SECRET: 'test-only-secret-at-least-32-characters',
  };
  expect(readConfig(env).BIND_HOST).toBe('127.0.0.1');
  expect(readConfig({ ...env, BIND_HOST: '0.0.0.0' }).BIND_HOST).toBe(
    '0.0.0.0',
  );
});
