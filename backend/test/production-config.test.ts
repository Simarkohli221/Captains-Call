import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseEnv } from '../src/config/env.js';
import { assertProductionTarget, isLocalHostname, productionTargetProblems } from '../src/db/production-target.js';

describe('production environment rules', () => {
  it('requires CORS_ORIGINS to be set explicitly in production', () => {
    assert.throws(() => parseEnv({ NODE_ENV: 'production' }), /CORS_ORIGINS: must be set in production/);
  });

  it('rejects origins with a trailing slash, a path or plain http in production', () => {
    assert.throws(
      () => parseEnv({ NODE_ENV: 'production', CORS_ORIGINS: 'https://app.vercel.app/' }),
      /no path or trailing slash/,
    );
    assert.throws(() => parseEnv({ NODE_ENV: 'production', CORS_ORIGINS: 'https://app.vercel.app/x' }), /no path/);
    assert.throws(() => parseEnv({ NODE_ENV: 'production', CORS_ORIGINS: 'http://app.example.com' }), /https/);
    assert.throws(() => parseEnv({ NODE_ENV: 'production', CORS_ORIGINS: '*' }), /not a valid origin/);
  });

  it('accepts a list of https origins in production', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://captains-call.vercel.app, https://www.example.com',
    });
    assert.deepEqual(env.CORS_ORIGINS, ['https://captains-call.vercel.app', 'https://www.example.com']);
  });

  it('keeps the localhost default outside production', () => {
    assert.deepEqual(parseEnv({ NODE_ENV: 'development' }).CORS_ORIGINS, ['http://localhost:5173']);
  });
});

describe('production database target guard', () => {
  const hosted = 'postgres://app:secret@ep-example-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require';

  it('accepts a hosted database over TLS', () => {
    assert.deepEqual(productionTargetProblems(hosted, false), []);
    assert.deepEqual(productionTargetProblems(hosted.replace('?sslmode=require', ''), true), []);
  });

  it('refuses local hosts', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]', '0.0.0.0', 'db.localhost', 'pc.local']) {
      const problems = productionTargetProblems(`postgres://app:secret@${host}:5432/captains_call?sslmode=require`, true);
      assert.ok(problems.some((p) => p.includes('local address')), host);
    }
    assert.ok(isLocalHostname('LOCALHOST'));
    assert.ok(!isLocalHostname('ep-example.neon.tech'));
  });

  it('refuses a host given as a query parameter (unix socket)', () => {
    for (const url of [
      'postgres:///captains_call?host=/var/run/postgresql',
      'postgres://app@ep-example.neon.tech/neondb?host=localhost&sslmode=require',
    ]) {
      assert.ok(productionTargetProblems(url, true).some((p) => p.includes('local address')), url);
    }
    // Not even parseable as a URL: refused as well.
    assert.deepEqual(productionTargetProblems('postgres://app@/captains_call?host=/tmp', true), [
      'DATABASE_URL is not a valid URL',
    ]);
  });

  it('refuses test databases and connections without TLS', () => {
    assert.ok(productionTargetProblems(hosted.replace('/neondb', '/captains_call_test'), true).some((p) => p.includes('test')));
    assert.ok(productionTargetProblems(hosted.replace('?sslmode=require', ''), false).some((p) => p.includes('TLS')));
    assert.ok(productionTargetProblems(hosted.replace('sslmode=require', 'sslmode=prefer'), false).some((p) => p.includes('TLS')));
  });

  it('refuses a missing URL and never echoes the password', () => {
    assert.throws(() => assertProductionTarget(undefined, true), /not set/);
    assert.throws(
      () => assertProductionTarget('postgres://app:topsecret@localhost/captains_call', false),
      (error: Error) => !error.message.includes('topsecret') && /Refusing/.test(error.message),
    );
  });
});
