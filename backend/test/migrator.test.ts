import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checksumSql, computeStatus, loadMigrations, type AppliedMigration } from '../src/db/migrator.js';
import { describeDatabaseError, redactConnectionString } from '../src/db/errors.js';

// Unit tests: no database required.

let workDir: string;

before(async () => {
  workDir = await mkdtemp(path.join(tmpdir(), 'cc-migrations-'));
});

after(async () => {
  await rm(workDir, { recursive: true, force: true });
});

async function makeDir(name: string, files: Record<string, string>): Promise<string> {
  const dir = path.join(workDir, name);
  await mkdir(dir);
  for (const [file, content] of Object.entries(files)) await writeFile(path.join(dir, file), content);
  return dir;
}

describe('loadMigrations', () => {
  it('loads the real migrations in order, each with a rollback', async () => {
    const migrations = await loadMigrations();
    const versions = migrations.map((m) => m.version);
    assert.deepEqual(versions, versions.toSorted((a, b) => a - b));
    assert.ok(migrations.length >= 3);
    for (const migration of migrations) {
      assert.ok(migration.downSql, `${migration.name} should have a .down.sql`);
      assert.match(migration.checksum, /^[0-9a-f]{64}$/);
    }
  });

  it('sorts numerically and pairs up/down files', async () => {
    const dir = await makeDir('valid', {
      '0002_second.up.sql': 'SELECT 2;',
      '0001_first.up.sql': 'SELECT 1;',
      '0001_first.down.sql': 'SELECT -1;',
      'README.md': 'ignored',
    });
    const migrations = await loadMigrations(dir);
    assert.deepEqual(migrations.map((m) => m.name), ['first', 'second']);
    assert.equal(migrations[0]!.downSql, 'SELECT -1;');
    assert.equal(migrations[1]!.downSql, null);
  });

  it('rejects badly named SQL files', async () => {
    const dir = await makeDir('bad-name', { '1_oops.sql': 'SELECT 1;' });
    await assert.rejects(loadMigrations(dir), /Invalid migration file name/);
  });

  it('rejects a down file without an up file', async () => {
    const dir = await makeDir('down-only', { '0001_x.down.sql': 'SELECT 1;' });
    await assert.rejects(loadMigrations(dir), /has no \.up\.sql/);
  });

  it('rejects two migrations sharing a version number', async () => {
    const dir = await makeDir('dup', { '0001_a.up.sql': 'SELECT 1;', '0001_b.up.sql': 'SELECT 1;' });
    await assert.rejects(loadMigrations(dir), /used by both/);
  });
});

describe('checksumSql', () => {
  it('is insensitive to CRLF vs LF line endings', () => {
    assert.equal(checksumSql('SELECT 1;\r\nSELECT 2;\r\n'), checksumSql('SELECT 1;\nSELECT 2;\n'));
  });

  it('changes when the SQL changes', () => {
    assert.notEqual(checksumSql('SELECT 1;'), checksumSql('SELECT 2;'));
  });
});

describe('computeStatus', () => {
  const file = (version: number, sql: string) => ({
    version,
    name: `m${version}`,
    upSql: sql,
    downSql: null,
    checksum: checksumSql(sql),
  });
  const applied = (version: number, sql: string): AppliedMigration => ({
    version,
    name: `m${version}`,
    checksum: checksumSql(sql),
    appliedAt: new Date(),
  });

  it('classifies pending, modified and missing migrations', () => {
    const status = computeStatus(
      [file(1, 'a'), file(2, 'b-edited'), file(4, 'd')],
      [applied(1, 'a'), applied(2, 'b'), applied(3, 'c')],
    );
    assert.deepEqual(status.pending.map((m) => m.version), [4]);
    assert.deepEqual(status.modified.map((m) => m.version), [2]);
    assert.deepEqual(status.missing.map((m) => m.version), [3]);
  });
});

describe('database error helpers', () => {
  it('maps common PostgreSQL error codes to actionable messages', () => {
    assert.match(describeDatabaseError({ code: '28P01', message: 'x' }), /password/);
    assert.match(describeDatabaseError({ code: '3D000', message: 'x' }), /does not exist/);
    assert.match(describeDatabaseError({ code: 'ECONNREFUSED', message: 'x' }), /refused/);
    assert.match(
      describeDatabaseError(new AggregateError([Object.assign(new Error('x'), { code: 'ECONNREFUSED' })])),
      /refused/,
    );
    assert.equal(describeDatabaseError(new Error('something else')), 'something else');
  });

  it('redacts passwords from connection strings', () => {
    const redacted = redactConnectionString('postgres://user:s3cr%40t@localhost:5432/db');
    assert.ok(!redacted.includes('s3cr'));
    assert.match(redacted, /user:\*\*\*@localhost:5432\/db/);
  });
});
