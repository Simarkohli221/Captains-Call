/**
 * Captain Mode challenge generator.
 *
 *   npm run captain-mode -- check      validate every catalogue entry, write nothing
 *   npm run captain-mode -- generate   store snapshots (and actual decisions) for valid entries
 *
 *   npm run captain-mode:prod -- check|generate   the same against backend/.env.production
 *                                                (refuses local or test databases)
 *
 * Uses DATABASE_URL. Safe to re-run: existing snapshots are never modified.
 * Never prints the actual bowler, so running it does not spoil the challenges.
 */
import { closePool, describeConfiguredDatabase, requirePool } from '../../db/pool.js';
import { describeDatabaseError } from '../../db/errors.js';
import { assertProductionTarget } from '../../db/production-target.js';
import { env } from '../../config/env.js';
import { CHALLENGE_CATALOGUE, catalogueKey } from './catalogue.js';
import { evaluateEntry, generateChallenge } from './scenario-generator.js';

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const production = argv.includes('--production');
  const command = argv.find((arg) => arg !== '--production');
  if (command !== 'check' && command !== 'generate') {
    console.error('usage: captain-mode <check|generate> [--production]');
    return 2;
  }
  if (production) {
    try {
      assertProductionTarget(env.DATABASE_URL, env.DATABASE_SSL);
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      return 1;
    }
  }
  const pool = requirePool();
  console.log(`database: ${describeConfiguredDatabase()}${production ? ' (PRODUCTION)' : ''}`);
  let rejected = 0;
  try {
    for (const entry of CHALLENGE_CATALOGUE) {
      const key = catalogueKey(entry);
      if (command === 'check') {
        const { result } = await evaluateEntry(pool, entry);
        if (result.ok) {
          const s = result.state;
          console.log(`  ok        ${key}  ${s.battingTeam} ${s.score}/${s.wickets}, ${s.candidates.length} options`);
        } else {
          rejected++;
          console.log(`  rejected  ${key}  ${result.reasons.join('; ')}`);
        }
        continue;
      }
      const outcome = await generateChallenge(pool, entry);
      if (outcome.status === 'rejected') {
        rejected++;
        console.log(`  rejected  ${key}  ${outcome.reasons.join('; ')}`);
      } else if (outcome.status === 'exists') {
        console.log(`  exists    ${key}  snapshot ${outcome.snapshotId}`);
      } else {
        console.log(`  created   ${key}  snapshot ${outcome.snapshotId}  (${outcome.summary})`);
      }
    }
  } catch (error) {
    console.error(`failed: ${describeDatabaseError(error)}`);
    return 1;
  } finally {
    await closePool();
  }
  console.log(`${CHALLENGE_CATALOGUE.length - rejected} valid, ${rejected} rejected`);
  return 0;
}

process.exitCode = await main();
