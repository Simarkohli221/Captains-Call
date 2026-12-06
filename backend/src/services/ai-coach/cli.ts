/**
 * AI Reasoning Coach: manual verification (never run by npm test).
 *
 *   npm run ai-coach -- check                 configuration + a metadata request to Gemini
 *                                             (models.get: no content generation)
 *   npm run ai-coach -- context <decisionId>  print the exact context the model would receive
 *                                             for a locked decision, and its SHA-256
 *
 * Never prints the API key. "context" reads only the evaluation_inputs view.
 */
import { env } from '../../config/env.js';
import { closePool, describeConfiguredDatabase, requirePool } from '../../db/pool.js';
import { getEvaluationInput } from '../../db/repositories/evaluation-inputs.repository.js';
import { buildEvaluationContext, serializeContext } from './evaluation-context.js';
import { describeGeminiModel } from './gemini-evaluator.js';
import { RUBRIC_VERSION } from './rubric.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function check(): Promise<number> {
  console.log(`rubric:      ${RUBRIC_VERSION}`);
  console.log(`model:       ${env.GEMINI_MODEL}`);
  console.log(`timeout:     ${env.GEMINI_TIMEOUT_MS} ms, max attempts ${env.GEMINI_MAX_ATTEMPTS}`);
  console.log(`api key:     ${env.GEMINI_API_KEY ? 'set' : 'NOT SET'}`);
  if (!env.GEMINI_API_KEY) {
    console.error('GEMINI_API_KEY is not set in backend/.env: the AI coach will answer 503 AI_NOT_CONFIGURED.');
    return 1;
  }
  try {
    const model = await describeGeminiModel({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL, timeoutMs: env.GEMINI_TIMEOUT_MS });
    console.log(`reachable:   yes (${model.name}${model.displayName ? `, "${model.displayName}"` : ''}, input ${model.inputTokenLimit ?? '?'} / output ${model.outputTokenLimit ?? '?'} tokens)`);
    return 0;
  } catch (error) {
    console.error(`reachable:   no (${error instanceof Error ? error.message : String(error)})`);
    return 1;
  }
}

async function context(decisionId: string | undefined): Promise<number> {
  if (!decisionId || !UUID.test(decisionId)) {
    console.error('usage: ai-coach context <decisionId>');
    return 2;
  }
  const pool = requirePool();
  console.error(`database: ${describeConfiguredDatabase()}`);
  const row = await getEvaluationInput(pool, decisionId);
  if (!row) {
    console.error('No locked decision with that id.');
    return 1;
  }
  const { json, sha256 } = serializeContext(buildEvaluationContext(row));
  console.log(JSON.stringify(JSON.parse(json), null, 2));
  console.error(`sha256: ${sha256}  (${json.length} characters)`);
  return 0;
}

async function main(): Promise<number> {
  const [command, arg] = process.argv.slice(2);
  try {
    if (command === 'check') return await check();
    if (command === 'context') return await context(arg);
    console.error('usage: ai-coach <check|context <decisionId>>');
    return 2;
  } finally {
    await closePool();
  }
}

process.exitCode = await main();
