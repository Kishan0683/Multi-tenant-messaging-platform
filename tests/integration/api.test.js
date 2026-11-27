import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createApp } from '../../src/app.js';
import { databasePool, transaction } from '../../src/config/database.js';
import { databaseUrl } from '../../src/config/env.js';
import { createLogger } from '../../src/config/logger.js';
import { migrate } from '../../scripts/migrations.js';

const logger = createLogger('silent');
const cursorSecret = randomUUID();
const schema = `api_${randomUUID().replaceAll('-', '')}`;
const payload = {
  tenantId: 'tenant-a',
  conversationId: 'conv-100',
  to: '+919876543210',
  text: 'Your Order has shipped',
};
const eventsPath = '/api/v1/webhooks/provider';
let admin;
let pool;
let api;
let connectionString;
let schemaCreated = false;

function scopedPool(options, searchPath = schema) {
  const target = new URL(connectionString);
  target.searchParams.set('options', `-c search_path=${searchPath}`);
  target.searchParams.set('application_name', schema);
  return databasePool(target.href, logger, options);
}

function makeApi(database) {
  return request(createApp({ pool: database, logger, cursorSecret }));
}

async function postRawMessage(body, contentType) {
  const server = createApp({ pool, logger, cursorSecret }).listen(
    0,
    '127.0.0.1',
  );
  try {
    await once(server, 'listening');
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/v1/messages`,
      {
        method: 'POST',
        headers: {
          'x-tenant-id': payload.tenantId,
          'content-type': contentType,
        },
        body,
      },
    );
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

beforeAll(async () => {
  const parsed = databaseUrl.safeParse(process.env.TEST_DATABASE_URL);
  if (
    !parsed.success ||
    !/^\/[a-zA-Z0-9_]+_test$/.test(new URL(parsed.data).pathname)
  ) {
    throw new Error(
      'Set TEST_DATABASE_URL to a dedicated PostgreSQL database with a name ending in _test',
    );
  }
  connectionString = parsed.data;
  admin = databasePool(connectionString, logger);
  const database = (await admin.query('SELECT current_database() AS name'))
    .rows[0].name;
  if (`/${database}` !== new URL(connectionString).pathname)
    throw new Error('Connected database does not match TEST_DATABASE_URL');
  await admin.query(`CREATE SCHEMA "${schema}"`);
  schemaCreated = true;
  pool = scopedPool();
  const scope = (await pool.query('SELECT current_schema() AS name')).rows[0]
    .name;
  if (scope !== schema)
    throw new Error('Test pool did not select the isolated schema');
  await migrate(pool, logger);
  await migrate(pool, logger);
  api = makeApi(pool);
});

beforeEach(async () => {
  await pool.query(`TRUNCATE "${schema}".webhook_events, "${schema}".messages`);
});

afterAll(async () => {
  try {
    await pool?.end();
    if (schemaCreated) await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
  } finally {
    await admin?.end();
  }
});

async function create(overrides = {}) {
  const body = { ...payload, ...overrides };
  const response = await api
    .post('/api/v1/messages')
    .set('x-tenant-id', body.tenantId)
    .send(body)
    .expect(201);
  return response.body.data;
}

const details = (messageId, tenant = payload.tenantId, client = api) =>
  client.get(`/api/v1/messages/${messageId}`).set('x-tenant-id', tenant);

const history = (
  query = {},
  tenant = payload.tenantId,
  conversation = payload.conversationId,
) =>
  api
    .get(`/api/v1/conversations/${conversation}/messages`)
    .set('x-tenant-id', tenant)
    .query(query);

function event(
  messageId,
  status = 'SENT',
  occurredAt = '2026-10-16T08:30:00Z',
  eventId = randomUUID(),
) {
  return { eventId, messageId, status, occurredAt };
}

const postEvent = (body) => api.post(eventsPath).send(body);

async function storedMessage(messageId) {
  const { rows } = await pool.query('SELECT * FROM messages WHERE id = $1', [
    messageId,
  ]);
  return rows[0];
}

async function storedEvents() {
  const { rows } = await pool.query(
    'SELECT * FROM webhook_events ORDER BY event_id',
  );
  return rows;
}

async function seed(
  count,
  {
    tenant = payload.tenantId,
    conversation = payload.conversationId,
    timestamp = '2026-10-16T08:30:00.123456Z',
    prefix = 'seed',
  } = {},
) {
  await pool.query(
    `INSERT INTO messages (id, tenant_id, conversation_id, recipient, text, created_at)
    SELECT $1 || '-' || lpad(n::text, 3, '0'), $2, $3, $4, $5, $6::timestamptz
    FROM generate_series(1, $7::integer) AS n`,
    [prefix, tenant, conversation, payload.to, payload.text, timestamp, count],
  );
}

describe('messages', () => {
  it('creates a queued row and retrieves the persisted message', async () => {
    const response = await api
      .post('/api/v1/messages')
      .set('x-tenant-id', payload.tenantId)
      .send(payload)
      .expect(201);
    const message = response.body.data;
    expect(message).toMatchObject({
      ...payload,
      status: 'QUEUED',
      statusOccurredAt: null,
    });
    expect(message.messageId).toMatch(/^msg-[a-f0-9-]{36}$/);
    expect(Number.isFinite(Date.parse(message.createdAt))).toBe(true);
    expect(Number.isFinite(Date.parse(message.updatedAt))).toBe(true);
    expect(response.headers.location).toBe(
      `/api/v1/messages/${message.messageId}`,
    );
    expect(response.headers['x-request-id']).toMatch(/^[a-f0-9-]{36}$/);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(await storedMessage(message.messageId)).toMatchObject({
      status: 'QUEUED',
      tenant_id: payload.tenantId,
      recipient: payload.to,
      text: payload.text,
    });
    expect((await details(message.messageId).expect(200)).body).toEqual(
      response.body,
    );
  });

  it.each([
    ['missing required fields', {}],
    ['empty text', { ...payload, text: '  ' }],
    ['oversized text', { ...payload, text: 'a'.repeat(4097) }],
    ['null text', { ...payload, text: null }],
    ['invalid recipient', { ...payload, to: '09876543210' }],
    ['extra properties', { ...payload, status: 'READ' }],
  ])('rejects %s', async (_case, body) => {
    const response = await api
      .post('/api/v1/messages')
      .set('x-tenant-id', payload.tenantId)
      .send(body)
      .expect(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect((await pool.query('SELECT id FROM messages')).rowCount).toBe(0);
  });

  it('requires valid tenant credentials across scoped endpoints', async () => {
    await api.post('/api/v1/messages').send(payload).expect(401);
    await api
      .get('/api/v1/messages/msg-123')
      .set('x-tenant-id', 'invalid tenant')
      .expect(401);
    await api.get('/api/v1/conversations/conv-100/messages').expect(401);
  });

  it('rejects a mismatched create tenant and hides cross-tenant details', async () => {
    await api
      .post('/api/v1/messages')
      .set('x-tenant-id', 'tenant-b')
      .send(payload)
      .expect(403);
    expect((await pool.query('SELECT id FROM messages')).rowCount).toBe(0);
    const message = await create();
    const other = await details(message.messageId, 'tenant-b').expect(404);
    const missing = await details('msg-123').expect(404);
    expect(other.body).toEqual(missing.body);
  });

  it('returns safe errors for malformed JSON, oversized bodies and unknown routes', async () => {
    const malformed = await api
      .post('/api/v1/messages')
      .set('x-tenant-id', payload.tenantId)
      .type('json')
      .send('{"text":')
      .expect(400);
    expect(malformed.body.error.code).toBe('MALFORMED_JSON');
    const oversized = await postEvent({ input: 'a'.repeat(32768) }).expect(413);
    expect(oversized.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    const unknown = await api.get('/missing').expect(404);
    expect(unknown.body.error.code).toBe('ROUTE_NOT_FOUND');
  });

  it('prevents caching both tenant data and tenant-scoped errors', async () => {
    const { messageId } = await create();
    await history({}, 'tenant-a')
      .expect('Cache-Control', 'no-store')
      .expect(200);
    await history({}, 'tenant-b')
      .expect('Cache-Control', 'no-store')
      .expect(200);
    await details(messageId).expect('Cache-Control', 'no-store').expect(200);
    await details(messageId, 'tenant-b')
      .expect('Cache-Control', 'no-store')
      .expect(404);
    await api
      .get(`/api/v1/messages/${messageId}`)
      .expect('Cache-Control', 'no-store')
      .expect(401);
  });

  it('rejects malformed UTF-8 before it can be stored as a replacement character', async () => {
    const template = JSON.stringify({ ...payload, text: 'REPLACE-HERE' });
    const [prefix, suffix] = template.split('REPLACE-HERE');
    const invalid = Buffer.concat([
      Buffer.from(prefix),
      Buffer.from([255]),
      Buffer.from(suffix),
    ]);
    const response = await postRawMessage(invalid, 'application/json');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('MALFORMED_JSON');
    expect((await pool.query('SELECT id FROM messages')).rowCount).toBe(0);
    const text = 'Client’s message with café text';
    expect((await create({ text })).text).toBe(text);
  });

  it('returns 415 for unsupported JSON charset', async () => {
    const response = await postRawMessage(
      Buffer.from(JSON.stringify(payload), 'utf16le'),
      'application/json; charset=utf-16le',
    );
    expect(response.status).toBe(415);
    expect(response.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
  });
});

describe('provider webhook', () => {
  it('applies SENT, DELIVERED and READ in sequence with provider timestamps', async () => {
    const { messageId } = await create();
    for (const [status, time] of [
      ['SENT', '08:30:00'],
      ['DELIVERED', '08:31:00'],
      ['READ', '08:32:00'],
    ]) {
      const body = event(messageId, status, `2026-10-16T${time}Z`);
      const response = await postEvent(body).expect(200);
      expect(response.body.data).toEqual({
        eventId: body.eventId,
        messageId,
        outcome: 'APPLIED',
        duplicate: false,
      });
      expect((await details(messageId).expect(200)).body.data).toMatchObject({
        status,
        statusOccurredAt: `2026-10-16T${time}.000Z`,
      });
      expect(await storedMessage(messageId)).toMatchObject({
        status,
        status_occurred_at: new Date(body.occurredAt),
      });
    }
    expect(
      (await storedEvents()).map(
        ({ processing_outcome }) => processing_outcome,
      ),
    ).toEqual(Array(3).fill('APPLIED'));
  });

  it('applies FAILED and treats it as terminal', async () => {
    const { messageId } = await create();
    const failed = await postEvent(event(messageId, 'FAILED')).expect(200);
    expect(failed.body.data.outcome).toBe('APPLIED');
    const recovery = await postEvent(
      event(messageId, 'READ', '2026-10-16T09:00:00Z'),
    ).expect(200);
    expect(recovery.body.data.outcome).toBe('IGNORED_TRANSITION');
    expect((await storedMessage(messageId)).status).toBe('FAILED');
  });

  it('recognizes identical duplicates and preserves the original event on conflict', async () => {
    const { messageId } = await create();
    const first = event(messageId);
    await postEvent(first).expect(200);
    const originalMessage = await storedMessage(messageId);
    const originalEvents = await storedEvents();
    const duplicate = await postEvent({
      ...first,
      occurredAt: '2026-10-16T14:00:00+05:30',
    }).expect(200);
    expect(duplicate.body.data).toMatchObject({
      duplicate: true,
      outcome: 'APPLIED',
    });
    for (const body of [
      { ...first, status: 'FAILED' },
      { ...first, occurredAt: '2026-10-16T09:00:00Z' },
      { ...first, messageId: 'msg-123' },
    ]) {
      expect((await postEvent(body).expect(409)).body.error.code).toBe(
        'EVENT_ID_CONFLICT',
      );
    }
    expect(await storedEvents()).toEqual(originalEvents);
    expect(await storedMessage(messageId)).toEqual(originalMessage);
    await expect(
      pool.query(
        `INSERT INTO webhook_events
      SELECT * FROM webhook_events WHERE event_id = $1`,
        [first.eventId],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('commits one event under simultaneous duplicate deliveries', async () => {
    const { messageId } = await create();
    const body = event(messageId);
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => postEvent(body).expect(200)),
    );
    expect(responses.filter(({ body }) => !body.data.duplicate)).toHaveLength(
      1,
    );
    expect(responses.every(({ body }) => body.data.outcome === 'APPLIED')).toBe(
      true,
    );
    expect(await storedEvents()).toHaveLength(1);
    expect((await storedMessage(messageId)).status).toBe('SENT');
  });

  it('rejects an unknown message with no retained event and enforces the foreign key', async () => {
    const body = event('msg-123');
    expect((await postEvent(body).expect(404)).body.error.code).toBe(
      'MESSAGE_NOT_FOUND',
    );
    expect(await storedEvents()).toEqual([]);
    await expect(
      pool.query(
        `INSERT INTO webhook_events (event_id, message_id, status, occurred_at, processing_outcome)
      VALUES ($1, $2, $3, $4, 'APPLIED')`,
        [body.eventId, body.messageId, body.status, body.occurredAt],
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it.each([
    ['unsupported status', { status: 'QUEUED' }],
    ['invalid timestamp', { occurredAt: 'not-a-timestamp' }],
    ['nonexistent date', { occurredAt: '2026-02-29T08:30:00Z' }],
    ['missing timezone', { occurredAt: '2026-10-16T08:30:00' }],
    [
      'submillisecond provider timestamp',
      { occurredAt: '2026-10-16T08:30:00.0001Z' },
    ],
  ])('rejects %s', async (_case, overrides) => {
    const { messageId } = await create();
    await postEvent({ ...event(messageId), ...overrides }).expect(400);
    expect(await storedEvents()).toEqual([]);
    expect((await storedMessage(messageId)).status).toBe('QUEUED');
  });

  it('stores ignored outcomes without modifying effective status timestamps', async () => {
    const { messageId } = await create();
    const base = event(messageId, 'DELIVERED');
    expect((await postEvent(base).expect(200)).body.data.outcome).toBe(
      'APPLIED',
    );
    const before = await storedMessage(messageId);
    for (const [status, occurredAt, outcome] of [
      ['READ', '2026-10-16T08:29:00Z', 'IGNORED_OLDER'],
      ['DELIVERED', '2026-10-16T08:31:00Z', 'IGNORED_SAME_STATUS'],
      ['READ', base.occurredAt, 'IGNORED_EQUAL_TIMESTAMP'],
      ['SENT', '2026-10-16T08:32:00Z', 'IGNORED_TRANSITION'],
    ]) {
      const ignored = event(messageId, status, occurredAt);
      expect((await postEvent(ignored).expect(200)).body.data).toMatchObject({
        outcome,
        duplicate: false,
      });
      const row = (await storedEvents()).find(
        ({ event_id }) => event_id === ignored.eventId,
      );
      expect(row).toMatchObject({
        processing_outcome: outcome,
        processed_at: expect.any(Date),
        received_at: expect.any(Date),
      });
      expect(await storedMessage(messageId)).toEqual(before);
    }
  });

  it('accepts a skipped progression and ignores SENT after READ', async () => {
    const { messageId } = await create();
    expect(
      (await postEvent(event(messageId, 'READ')).expect(200)).body.data.outcome,
    ).toBe('APPLIED');
    expect(
      (
        await postEvent(
          event(messageId, 'SENT', '2026-10-16T09:00:00Z'),
        ).expect(200)
      ).body.data.outcome,
    ).toBe('IGNORED_TRANSITION');
    expect((await storedMessage(messageId)).status).toBe('READ');
  });

  it('serializes concurrent status events without regressing', async () => {
    const { messageId } = await create();
    const read = event(messageId, 'READ', '2026-10-16T09:00:00Z');
    const responses = await Promise.all([
      postEvent(event(messageId, 'SENT', '2026-10-16T08:00:00Z')).expect(200),
      postEvent(event(messageId, 'DELIVERED', '2026-10-16T08:30:00Z')).expect(
        200,
      ),
      postEvent(read).expect(200),
    ]);
    expect(responses[2].body.data.outcome).toBe('APPLIED');
    expect(await storedMessage(messageId)).toMatchObject({
      status: 'READ',
      status_occurred_at: new Date(read.occurredAt),
    });
    expect(await storedEvents()).toHaveLength(3);
  });

  it('blocks real concurrent duplicates, conflicts and competing statuses until the winner commits', async () => {
    const { messageId } = await create();
    const read = event(messageId, 'READ', '2026-10-16T09:00:00Z');
    const older = event(messageId, 'SENT', '2026-10-16T08:00:00Z');
    await pool.query(`CREATE FUNCTION hold_read_commit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        PERFORM pg_advisory_xact_lock(184350278, hashtext(current_schema()));
        RETURN NEW;
      END $$;
      CREATE TRIGGER hold_read BEFORE UPDATE ON webhook_events
        FOR EACH ROW WHEN (NEW.status = 'READ') EXECUTE FUNCTION hold_read_commit();`);
    const gate = await pool.connect();
    const pending = [];
    function launch(body) {
      pending.push(
        postEvent(body).then(
          (response) => response,
          (error) => error,
        ),
      );
    }
    function waitForBlocked(query, count) {
      return vi.waitFor(
        async () => {
          const result = await pool.query(
            `SELECT count(*)::integer AS count FROM pg_stat_activity
          WHERE application_name = $1 AND query LIKE $2 AND cardinality(pg_blocking_pids(pid)) > 0`,
            [schema, query],
          );
          expect(result.rows[0].count).toBe(count);
        },
        { timeout: 2000, interval: 25 },
      );
    }
    let responses;
    try {
      await gate.query(
        'SELECT pg_advisory_lock(184350278, hashtext(current_schema()))',
      );
      launch(read);
      await waitForBlocked('UPDATE webhook_events%', 1);
      launch(read);
      launch({ ...read, status: 'FAILED' });
      launch(older);
      await waitForBlocked('INSERT INTO webhook_events%', 2);
      await waitForBlocked('SELECT status, status_occurred_at%', 1);
      expect((await details(messageId).expect(200)).body.data.status).toBe(
        'QUEUED',
      );
      expect(await storedEvents()).toEqual([]);
    } finally {
      try {
        await gate.query(
          'SELECT pg_advisory_unlock(184350278, hashtext(current_schema()))',
        );
      } finally {
        gate.release();
        responses = await Promise.all(pending);
        await pool.query(
          'DROP TRIGGER hold_read ON webhook_events; DROP FUNCTION hold_read_commit()',
        );
      }
    }
    expect(responses.map(({ status }) => status)).toEqual([200, 200, 409, 200]);
    expect(responses[0].body.data).toMatchObject({
      duplicate: false,
      outcome: 'APPLIED',
    });
    expect(responses[1].body.data).toMatchObject({
      duplicate: true,
      outcome: 'APPLIED',
    });
    expect(responses[2].body.error.code).toBe('EVENT_ID_CONFLICT');
    expect(responses[3].body.data).toMatchObject({
      duplicate: false,
      outcome: 'IGNORED_OLDER',
    });
    expect(await storedMessage(messageId)).toMatchObject({
      status: 'READ',
      status_occurred_at: new Date(read.occurredAt),
    });
    const committedEvents = await storedEvents();
    expect(committedEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event_id: read.eventId,
          status: 'READ',
          processing_outcome: 'APPLIED',
        }),
        expect.objectContaining({
          event_id: older.eventId,
          status: 'SENT',
          processing_outcome: 'IGNORED_OLDER',
        }),
      ]),
    );
    expect(committedEvents).toHaveLength(2);
  });

  it('rolls back the event and message update when finalization fails in PostgreSQL', async () => {
    const { messageId } = await create();
    const before = await storedMessage(messageId);
    const incoming = event(messageId);
    await pool.query(`CREATE FUNCTION reject_event_update() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'test finalization failure'; END $$;
      CREATE TRIGGER event_finalization_failure BEFORE UPDATE ON webhook_events
      FOR EACH ROW EXECUTE FUNCTION reject_event_update();`);
    try {
      const failed = await postEvent(incoming).expect(500);
      expect(failed.body.error).toEqual({
        code: 'INTERNAL_ERROR',
        message: 'Unexpected internal error',
        details: [],
      });
      expect(await storedMessage(messageId)).toEqual(before);
      expect(await storedEvents()).toEqual([]);
    } finally {
      await pool.query(
        'DROP TRIGGER event_finalization_failure ON webhook_events; DROP FUNCTION reject_event_update()',
      );
    }
    expect((await postEvent(incoming).expect(200)).body.data).toMatchObject({
      outcome: 'APPLIED',
      duplicate: false,
    });
  });
});

describe('history pagination', () => {
  it('returns an empty conversation', async () => {
    expect((await history().expect(200)).body.data).toEqual({
      messages: [],
      hasMore: false,
      nextCursor: null,
    });
  });

  it('supports default, custom, and maximum page sizes', async () => {
    await seed(22);
    const defaultPage = (await history().expect(200)).body.data;
    expect(defaultPage).toMatchObject({
      messages: expect.any(Array),
      hasMore: true,
      nextCursor: expect.any(String),
    });
    expect(defaultPage.messages).toHaveLength(20);
    expect(
      (await history({ limit: 3 }).expect(200)).body.data.messages,
    ).toHaveLength(3);
    await seed(90, { prefix: 'other' });
    expect(
      (await history({ limit: 100 }).expect(200)).body.data.messages,
    ).toHaveLength(100);
  });

  it.each([
    { limit: 0 },
    { limit: 101 },
    { limit: '1.5' },
    { limit: ['1', '2'] },
    { cursor: 'garbage' },
  ])('rejects malformed query %j', async (query) => {
    await history(query).expect(400);
  });

  it('pages exact timestamp ties and submillisecond neighbors without gaps or duplicates', async () => {
    await seed(1, {
      prefix: 'z-before',
      timestamp: '2026-10-16T08:30:00.123455Z',
    });
    await seed(5);
    await seed(1, {
      prefix: 'a-after',
      timestamp: '2026-10-16T08:30:00.123457Z',
    });
    const first = (await history({ limit: 2 }).expect(200)).body.data;
    const second = (
      await history({ limit: 2, cursor: first.nextCursor }).expect(200)
    ).body.data;
    const third = (
      await history({ limit: 2, cursor: second.nextCursor }).expect(200)
    ).body.data;
    const last = (
      await history({ limit: 2, cursor: third.nextCursor }).expect(200)
    ).body.data;
    const ids = [first, second, third, last].flatMap(({ messages }) =>
      messages.map(({ messageId }) => messageId),
    );
    expect(ids).toEqual([
      'z-before-001',
      'seed-001',
      'seed-002',
      'seed-003',
      'seed-004',
      'seed-005',
      'a-after-001',
    ]);
    expect(last).toMatchObject({ hasMore: false, nextCursor: null });
  });

  it('isolates tenants, conversations and signed cursors', async () => {
    await seed(2);
    await seed(1, { tenant: 'tenant-b', prefix: 'b' });
    await seed(1, { conversation: 'other', prefix: 'other' });
    const result = (await history({ limit: 1 }).expect(200)).body.data;
    expect(result.messages.map(({ messageId }) => messageId)).toEqual([
      'seed-001',
    ]);
    expect(
      (await history({}, 'tenant-b').expect(200)).body.data.messages.map(
        ({ messageId }) => messageId,
      ),
    ).toEqual(['b-001']);
    expect(
      (
        await history({}, 'tenant-a', 'other').expect(200)
      ).body.data.messages.map(({ messageId }) => messageId),
    ).toEqual(['other-001']);
    await history({ cursor: result.nextCursor }, 'tenant-b').expect(400);
    await history({ cursor: result.nextCursor }, 'tenant-a', 'other').expect(
      400,
    );
    const flip = result.nextCursor.startsWith('A') ? 'B' : 'A';
    await history({ cursor: flip + result.nextCursor.slice(1) }).expect(400);
  });
});

describe('health and persistence', () => {
  it('returns 503 when the selected schema has not been migrated', async () => {
    const empty = scopedPool(undefined, 'pg_catalog');
    try {
      const response = await makeApi(empty).get('/health').expect(503);
      expect(response.body.error.code).toBe('DATABASE_UNAVAILABLE');
    } finally {
      await empty.end();
    }
  });

  it('discards a transaction connection after the client read deadline', async () => {
    const { messageId } = await create();
    const short = scopedPool({ query_timeout: 300 });
    const blocker = await pool.connect();
    const incoming = event(messageId);
    try {
      await blocker.query('BEGIN');
      await blocker.query(
        'SELECT id FROM messages WHERE id = $1 FOR NO KEY UPDATE',
        [messageId],
      );
      const response = await makeApi(short)
        .post(eventsPath)
        .send(incoming)
        .expect(503);
      expect(response.body.error.code).toBe('DATABASE_UNAVAILABLE');
      expect(short.totalCount).toBe(0);
      expect(await storedEvents()).toEqual([]);
      expect((await storedMessage(messageId)).status).toBe('QUEUED');
    } finally {
      try {
        await blocker.query('ROLLBACK');
      } finally {
        blocker.release();
        await short.end();
      }
    }
    expect((await postEvent(incoming).expect(200)).body.data).toMatchObject({
      outcome: 'APPLIED',
      duplicate: false,
    });
  });

  it('fails a terminated checked-out connection and leaves the pool usable', async () => {
    const operation = transaction(pool, logger, async (client) => {
      const { rows } = await client.query('SELECT pg_backend_pid() AS pid');
      const killed = await admin.query(
        'SELECT pg_terminate_backend($1, 1000) AS terminated',
        [rows[0].pid],
      );
      expect(killed.rows[0].terminated).toBe(true);
      await delay(50);
    });
    await expect(operation).rejects.toMatchObject({ code: '57P01' });
    await api.get('/health').expect(200);
  });

  it('uses synchronous commit even when the session default is asynchronous', async () => {
    const single = scopedPool({ max: 1 });
    try {
      await single.query('SET SESSION synchronous_commit TO off');
      const setting = (db) =>
        db
          .query('SHOW synchronous_commit')
          .then(({ rows }) => rows[0].synchronous_commit);
      expect(await transaction(single, logger, setting)).toBe('on');
      expect(await setting(single)).toBe('off');
    } finally {
      await single.end();
    }
  });

  it('reports database availability and fails safely with an unavailable connection', async () => {
    expect((await api.get('/health').expect(200)).body.data).toEqual({
      status: 'ok',
      database: 'up',
    });
    const unavailable = databasePool(undefined, logger, {
      host: join(tmpdir(), randomUUID()),
      port: 5432,
    });
    try {
      const client = makeApi(unavailable);
      const response = await client.get('/health').expect(503);
      expect(response.body.error).toEqual({
        code: 'DATABASE_UNAVAILABLE',
        message: 'Database unavailable',
        details: [],
      });
      await details('msg-123', payload.tenantId, client).expect(503);
    } finally {
      await unavailable.end();
    }
  });

  it('retrieves a persisted message after replacing the application and its pool', async () => {
    const firstPool = scopedPool();
    let created;
    try {
      const first = await makeApi(firstPool)
        .post('/api/v1/messages')
        .set('x-tenant-id', payload.tenantId)
        .send(payload)
        .expect(201);
      created = first.body.data;
    } finally {
      await firstPool.end();
    }
    const nextPool = scopedPool();
    try {
      expect(
        (
          await details(
            created.messageId,
            payload.tenantId,
            makeApi(nextPool),
          ).expect(200)
        ).body.data,
      ).toEqual(created);
    } finally {
      await nextPool.end();
    }
  });
});
