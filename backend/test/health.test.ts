import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// These tests cover the API without PostgreSQL. Database-backed health checks
// are exercised in database.integration.test.ts. Remove any DATABASE_URL loaded
// from .env before the app (and its env module) is imported.
delete process.env.DATABASE_URL;
process.env.NODE_ENV = 'test';
const { createApp } = await import('../src/app.js');
const { parseEnv } = await import('../src/config/env.js');

let server: Server;
let baseUrl: string;

before(async () => {
  server = createApp().listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${port}`;
});

after(() => {
  server.close();
});

describe('GET /api/health', () => {
  it('reports liveness', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal(body.service, 'captains-call-backend');
    assert.equal(typeof body.uptimeSeconds, 'number');
    assert.ok(!Number.isNaN(Date.parse(body.timestamp as string)));
  });

  it('sets security headers', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });
});

describe('GET /api/health/ready without a database', () => {
  it('is ready outside production and reports the database as not configured', async () => {
    const res = await fetch(`${baseUrl}/api/health/ready`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      status: string;
      checks: { database: { status: string }; migrations: { status: string } };
    };
    assert.equal(body.status, 'ready');
    assert.equal(body.checks.database.status, 'not_configured');
    assert.equal(body.checks.migrations.status, 'unknown');
  });
});

describe('GET /api/health/db without a database', () => {
  it('returns 503 with not_configured', async () => {
    const res = await fetch(`${baseUrl}/api/health/db`);
    assert.equal(res.status, 503);
    const body = (await res.json()) as { database: { status: string }; server: unknown };
    assert.equal(body.database.status, 'not_configured');
    assert.equal(body.server, null);
  });
});

describe('unknown routes', () => {
  it('return a 404 error envelope', async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(res.status, 404);
    const body = (await res.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'NOT_FOUND');
  });

  it('reject malformed JSON with a 400 error envelope', async () => {
    const res = await fetch(`${baseUrl}/api/health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not json',
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'BAD_REQUEST');
  });
});

describe('parseEnv', () => {
  it('applies defaults and treats blank secrets as unset', () => {
    const env = parseEnv({ GEMINI_API_KEY: '', DATABASE_URL: '' });
    assert.equal(env.PORT, 4000);
    assert.deepEqual(env.CORS_ORIGINS, ['http://localhost:5173']);
    assert.equal(env.GEMINI_API_KEY, undefined);
    assert.equal(env.DATABASE_URL, undefined);
    assert.equal(env.DATABASE_POOL_MAX, 10);
  });

  it('rejects a non-postgres DATABASE_URL', () => {
    assert.throws(() => parseEnv({ DATABASE_URL: 'mysql://x@localhost/db' }), /DATABASE_URL/);
  });

  it('rejects an out-of-range DATABASE_POOL_MAX', () => {
    assert.throws(() => parseEnv({ DATABASE_POOL_MAX: '0' }), /DATABASE_POOL_MAX/);
  });
});
