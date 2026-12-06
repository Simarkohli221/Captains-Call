import { z } from 'zod';

/**
 * Environment configuration, validated once at startup.
 * The process fails fast with a readable message if anything is malformed,
 * rather than failing later at the point of use.
 */

const emptyToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/** A stable (non-preview) Gemini model; override with GEMINI_MODEL. */
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

const optionalSecret = z.preprocess(emptyToUndefined, z.string().min(1).optional());

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  DATABASE_URL: z.preprocess(
    emptyToUndefined,
    z
      .url({ protocol: /^postgres(ql)?$/, error: 'DATABASE_URL must be a postgres:// URL' })
      .optional(),
  ),
  DATABASE_SSL: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(10),
  GEMINI_API_KEY: optionalSecret,
  /** Gemini model id for the AI Reasoning Coach (see docs/captain-mode.md). */
  GEMINI_MODEL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{1,62}$/, { message: 'must be a Gemini model id such as gemini-3.5-flash-lite' })
      .default(DEFAULT_GEMINI_MODEL),
  ),
  /** Per-request timeout for one Gemini call. */
  GEMINI_TIMEOUT_MS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(5_000).max(120_000).default(45_000)),
  /** Total attempts per evaluation for transient failures (1 = no retry). Never unbounded. */
  GEMINI_MAX_ATTEMPTS: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(3).default(2)),
  CRICKETDATA_API_KEY: optionalSecret,
});

export type Env = z.infer<typeof envSchema>;

/**
 * Extra rules for NODE_ENV=production. A wrong CORS origin fails silently in
 * the browser, so it is caught at startup instead: the list must be set
 * explicitly and contain bare https origins (no path, no trailing slash).
 */
function productionIssues(source: NodeJS.ProcessEnv, env: Env): string[] {
  if (env.NODE_ENV !== 'production') return [];
  if (!source.CORS_ORIGINS?.trim()) {
    return ['CORS_ORIGINS: must be set in production, e.g. https://your-app.vercel.app'];
  }
  const issues: string[] = [];
  for (const origin of env.CORS_ORIGINS) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      issues.push(`CORS_ORIGINS: "${origin}" is not a valid origin`);
      continue;
    }
    if (parsed.origin !== origin) {
      issues.push(`CORS_ORIGINS: "${origin}" must be an origin only, with no path or trailing slash (${parsed.origin})`);
    } else if (parsed.protocol !== 'https:') {
      issues.push(`CORS_ORIGINS: "${origin}" must use https in production`);
    }
  }
  return issues;
}

export function parseEnv(source: NodeJS.ProcessEnv): Env {
  const result = envSchema.safeParse(source);
  const issues = result.success
    ? productionIssues(source, result.data)
    : result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`);
  if (!result.success || issues.length > 0) {
    throw new Error(`Invalid environment configuration:\n${issues.map((issue) => `  - ${issue}`).join('\n')}`);
  }
  return result.data;
}

function loadEnv(): Env {
  try {
    return parseEnv(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

export const env: Env = loadEnv();
