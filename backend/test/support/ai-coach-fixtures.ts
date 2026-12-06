import type { ModelReply, ModelRequest, ReasoningEvaluator } from '../../src/services/ai-coach/gemini-evaluator.js';

/**
 * Mock model for tests: no network, no quota. Each call takes the next scripted
 * step (a reply object, raw text, or an error to throw); the last step repeats.
 */
export type ScriptStep = string | Error | ((request: ModelRequest) => string | Promise<string>);

export class MockEvaluator implements ReasoningEvaluator {
  readonly model = 'mock-gemini';
  readonly requests: ModelRequest[] = [];
  private readonly steps: ScriptStep[];
  delayMs = 0;

  constructor(...steps: ScriptStep[]) {
    this.steps = steps.length > 0 ? steps : [validModelResponse()];
  }

  get calls(): number {
    return this.requests.length;
  }

  async generate(request: ModelRequest): Promise<ModelReply> {
    this.requests.push(request);
    const step = this.steps[Math.min(this.requests.length - 1, this.steps.length - 1)]!;
    if (this.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (step instanceof Error) throw step;
    const text = typeof step === 'function' ? await step(request) : step;
    return { text, modelVersion: 'mock-gemini-001' };
  }
}

export interface ModelResponseShape {
  scores: { statistical_reasoning: number; tactical_understanding: number; risk_assessment: number; decision_justification: number };
  total_score: number;
  summary: string;
  strengths: string[];
  improvements: string[];
  missed_factors: string[];
  evidence: { claim: string; source: string; interpretation: string }[];
  reasoning_quality: string;
  [extra: string]: unknown;
}

/** A valid structured response (total 62, "good"); override any field. */
export function modelResponse(overrides: Partial<ModelResponseShape> = {}): ModelResponseShape {
  return {
    scores: { statistical_reasoning: 15, tactical_understanding: 18, risk_assessment: 12, decision_justification: 17 },
    total_score: 62,
    summary: 'Sound tactical read of the chase, but the alternatives were not weighed.',
    strengths: ['Recognised that the required rate makes boundaries the main threat.'],
    improvements: ['Compare the chosen bowler with at least one alternative.'],
    missed_factors: ['Death-over sample size for the chosen bowler is small.'],
    evidence: [
      {
        claim: 'The chosen bowler has conceded 6 runs per over in death overs before this match.',
        source: 'selectedBowler.preMatch.deathOvers.economy',
        interpretation: 'Supports the choice, but only 6 death-over balls is a very small sample.',
      },
    ],
    reasoning_quality: 'good',
    ...overrides,
  };
}

export const validModelResponse = (overrides: Partial<ModelResponseShape> = {}) => JSON.stringify(modelResponse(overrides));
