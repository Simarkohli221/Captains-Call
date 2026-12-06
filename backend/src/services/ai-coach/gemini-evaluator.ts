import { ApiError, GoogleGenAI } from '@google/genai';
import { RESPONSE_JSON_SCHEMA } from './evaluation-response.js';

/**
 * The model call, behind an interface so tests can substitute a mock and
 * never spend real quota. The Gemini implementation uses the official
 * @google/genai SDK with structured JSON output.
 *
 * Retries are NOT done here (the SDK's own retry is switched off): the
 * evaluation service owns a single, bounded retry policy.
 */

export interface ModelRequest {
  systemInstruction: string;
  userPrompt: string;
}

export interface ModelReply {
  /** Raw JSON text produced by the model. */
  text: string;
  /** Model version reported by the API, or the requested id. */
  modelVersion: string;
}

export interface ReasoningEvaluator {
  /** Configured model id (stored with each evaluation). */
  readonly model: string;
  generate(request: ModelRequest): Promise<ModelReply>;
}

export type EvaluatorErrorKind =
  /** Too many requests right now (per-minute limit). */
  | 'rate_limited'
  /** Quota used up (e.g. requests per day on the free tier). */
  | 'quota_exhausted'
  | 'timeout'
  /** 5xx or network failure. */
  | 'unavailable'
  /** API key or model rejected (400/401/403/404). Not retried. */
  | 'configuration'
  /** Blocked, empty or truncated output. */
  | 'empty_response';

export class EvaluatorError extends Error {
  readonly kind: EvaluatorErrorKind;
  readonly retryAfterSeconds: number | undefined;
  /**
   * Sanitized diagnostic from Google's error body (status, reason, message),
   * for server logs only. Never sent to the client.
   */
  readonly detail: string | undefined;
  constructor(kind: EvaluatorErrorKind, message: string, retryAfterSeconds?: number, detail?: string) {
    super(message);
    this.name = 'EvaluatorError';
    this.kind = kind;
    this.retryAfterSeconds = retryAfterSeconds;
    this.detail = detail;
  }
}

export const MAX_ERROR_DETAIL_LENGTH = 300;

/** Removes API keys, tokens and credentials from text that may end up in logs. */
export function redactCredentials(text: string): string {
  return (
    text
      // Google API keys.
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
      // OAuth access tokens.
      .replace(/ya29\.[0-9A-Za-z._-]+/g, '[REDACTED]')
      // Authorization headers.
      .replace(/\b(Bearer|Basic)\s+[^\s"',;]+/gi, '$1 [REDACTED]')
      // key=..., api_key: "...", "x-goog-api-key": "...", token=..., password=...
      .replace(
        /\b((?:x-goog-)?api[_-]?key|key|access[_-]?token|token|secret|password|passwd)(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi,
        '$1$2[REDACTED]',
      )
      // user:password@ in connection strings.
      .replace(/(\/\/[^\s:/@]+):[^\s@/]+@/g, '$1:[REDACTED]@')
  );
}

function collapse(text: string): string {
  // One line, no control characters (no log injection).
  const printable = Array.from(text, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 0x20 || code === 0x7f ? ' ' : ch;
  }).join('');
  return printable.replace(/\s+/g, ' ').trim();
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/**
 * Extracts Google's status, reason and message from an SDK error message
 * (the SDK sets it to JSON.stringify(<error body>), sometimes prefixed with
 * "got status: ..."). Redacted, single-line, at most MAX_ERROR_DETAIL_LENGTH
 * characters. Falls back to the redacted raw text when the body is not JSON.
 */
export function googleErrorDetail(rawMessage: string, httpStatus?: number): string | undefined {
  const parts: string[] = [];
  if (typeof httpStatus === 'number') parts.push(`HTTP ${httpStatus}`);
  let body: unknown;
  const start = rawMessage.indexOf('{');
  if (start !== -1) {
    try {
      body = JSON.parse(rawMessage.slice(start));
    } catch {
      body = undefined;
    }
  }
  const error = (body as { error?: unknown } | undefined)?.error;
  if (error && typeof error === 'object') {
    const { status, message, details } = error as { status?: unknown; message?: unknown; details?: unknown };
    if (typeof status === 'string' && status) parts.push(status);
    const reasons = Array.isArray(details)
      ? details
          .map((d) => (d && typeof d === 'object' ? (d as { reason?: unknown }).reason : undefined))
          .filter((r): r is string => typeof r === 'string' && r.length > 0)
      : [];
    if (reasons.length > 0) parts.push(`reason=${[...new Set(reasons)].join(',')}`);
    if (typeof message === 'string' && message.trim()) parts.push(`message=${message}`);
  } else if (rawMessage.trim()) {
    parts.push(`raw=${rawMessage}`);
  }
  if (parts.length === 0) return undefined;
  return truncate(collapse(redactCredentials(parts.join(' '))), MAX_ERROR_DETAIL_LENGTH);
}

/** "Please retry in 41.2s" / "retryDelay": "41s" → 42 */
export function retryAfterFrom(message: string): number | undefined {
  const match = /retry(?:Delay)?[^0-9]{0,20}(\d+(?:\.\d+)?)\s*s/i.exec(message);
  return match ? Math.ceil(Number(match[1])) : undefined;
}

/** Maps an SDK/network error to an EvaluatorError. Never includes the API key. */
export function classifyGeminiError(error: unknown): EvaluatorError {
  if (error instanceof EvaluatorError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const name = error instanceof Error ? error.name : '';
  if (name === 'AbortError' || name === 'TimeoutError' || /timed? ?out|aborted/i.test(message)) {
    return new EvaluatorError('timeout', 'The AI service did not respond in time');
  }
  const status = error instanceof ApiError ? error.status : (error as { status?: unknown })?.status;
  const detail = googleErrorDetail(message, typeof status === 'number' ? status : undefined);
  if (status === 429) {
    // Gemini quota errors name the metric, e.g. "...requests_per_day..." / "PerDay".
    const daily = /per[_ ]?day|daily/i.test(message);
    return daily
      ? new EvaluatorError('quota_exhausted', 'The AI service quota for this API key is used up', retryAfterFrom(message), detail)
      : new EvaluatorError('rate_limited', 'The AI service is receiving too many requests', retryAfterFrom(message) ?? 60, detail);
  }
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return new EvaluatorError(
      'configuration',
      `The AI service rejected the configured API key or model (HTTP ${status})`,
      undefined,
      detail,
    );
  }
  if (typeof status === 'number' && status >= 500) {
    return new EvaluatorError('unavailable', `The AI service is temporarily unavailable (HTTP ${status})`, undefined, detail);
  }
  return new EvaluatorError('unavailable', 'Could not reach the AI service', undefined, detail);
}

export function createGeminiEvaluator(options: { apiKey: string; model: string; timeoutMs: number }): ReasoningEvaluator {
  const client = new GoogleGenAI({
    apiKey: options.apiKey,
    httpOptions: { timeout: options.timeoutMs, retryOptions: { attempts: 1 } },
  });
  return {
    model: options.model,
    async generate(request) {
      let response;
      try {
        response = await client.models.generateContent({
          model: options.model,
          contents: request.userPrompt,
          config: {
            systemInstruction: request.systemInstruction,
            temperature: 0,
            maxOutputTokens: 8192,
            responseMimeType: 'application/json',
            responseJsonSchema: RESPONSE_JSON_SCHEMA,
            abortSignal: AbortSignal.timeout(options.timeoutMs + 1_000),
          },
        });
      } catch (error) {
        throw classifyGeminiError(error);
      }
      const text = response.text?.trim();
      if (!text) {
        const reason = response.candidates?.[0]?.finishReason ?? response.promptFeedback?.blockReason ?? 'no content';
        throw new EvaluatorError('empty_response', `The AI service returned no evaluation (${String(reason)})`);
      }
      return { text, modelVersion: response.modelVersion?.trim() || options.model };
    },
  };
}

/** Cheap connectivity check for the manual verification CLI: metadata only, no generation. */
export async function describeGeminiModel(options: { apiKey: string; model: string; timeoutMs: number }) {
  const client = new GoogleGenAI({
    apiKey: options.apiKey,
    httpOptions: { timeout: options.timeoutMs, retryOptions: { attempts: 1 } },
  });
  try {
    const model = await client.models.get({ model: options.model });
    return {
      name: model.name ?? options.model,
      displayName: model.displayName ?? null,
      inputTokenLimit: model.inputTokenLimit ?? null,
      outputTokenLimit: model.outputTokenLimit ?? null,
    };
  } catch (error) {
    throw classifyGeminiError(error);
  }
}
