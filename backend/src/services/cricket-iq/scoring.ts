/**
 * Cricket IQ scoring. PURE and deterministic: no database, clock or model.
 *
 * Input: the stored total_score (0–100) of a participant's evaluated decisions
 * for ONE rubric version. Nothing else: no reasoning text or length, no actual
 * captain decisions, no match outcomes, no captain matching.
 *
 *   adjusted = (n·mean + priorWeight·neutralPrior) / (n + priorWeight)
 *   penalty  = min(penaltyCap, penaltyPerSd · sampleStandardDeviation)
 *   IQ       = round(clamp(adjusted − penalty, 0, 100))      shown only when n ≥ 3
 *
 * The IQ is recalculated from all evaluated decisions every time: it can go up
 * or down. It is not a cumulative points total.
 */

export const IQ_METHOD = {
  /** Weight of the neutral prior, in "imaginary decisions". */
  priorWeight: 2,
  /** Neutral prior score the adjusted mean starts from. */
  neutralPrior: 50,
  /** Penalty per point of sample standard deviation. */
  penaltyPerStandardDeviation: 0.25,
  /** Maximum consistency penalty. */
  penaltyCap: 10,
  /** Evaluated decisions needed before an IQ is shown. */
  minimumDecisions: 3,
  /** Smallest gap (out of 25) between best and worst dimension averages to name a strongest/weakest area. */
  dimensionGap: 1.5,
  maxScore: 100,
} as const;

export type Confidence = 'provisional' | 'medium' | 'high';
export type IqStatus = 'no_evaluations' | 'insufficient' | Confidence;

/** 3–4 provisional, 5–7 medium, 8 or more high. */
export const CONFIDENCE_BANDS: readonly { min: number; max: number | null; level: Confidence }[] = [
  { min: 3, max: 4, level: 'provisional' },
  { min: 5, max: 7, level: 'medium' },
  { min: 8, max: null, level: 'high' },
];

export interface ScoreSample {
  /** Number of evaluated decisions. */
  n: number;
  /** Mean total score, null when n = 0. */
  mean: number | null;
  /** Sample standard deviation, null when n < 2 (treated as 0). */
  standardDeviation: number | null;
}

export interface CricketIq {
  status: IqStatus;
  /** Shown only when n ≥ minimumDecisions; otherwise null. */
  score: number | null;
  confidence: Confidence | null;
  evaluatedDecisions: number;
  decisionsNeeded: number;
  components: {
    mean: number;
    standardDeviation: number;
    adjustedMean: number;
    consistencyPenalty: number;
    /** adjusted − penalty, clamped, before rounding. */
    unrounded: number;
  } | null;
  /** Highest IQ reachable with the current number of decisions (all scores 100). */
  ceiling: number;
}

const round2 = (value: number) => Math.round(value * 100) / 100;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function confidenceFor(n: number): Confidence | null {
  return CONFIDENCE_BANDS.find((band) => n >= band.min && (band.max === null || n <= band.max))?.level ?? null;
}

export function adjustedMean(n: number, mean: number): number {
  return (n * mean + IQ_METHOD.priorWeight * IQ_METHOD.neutralPrior) / (n + IQ_METHOD.priorWeight);
}

/** The best possible IQ after n decisions (every score 100, so no penalty). */
export function ceilingFor(n: number): number {
  return Math.round(adjustedMean(n, IQ_METHOD.maxScore));
}

export function consistencyPenalty(standardDeviation: number): number {
  return Math.min(IQ_METHOD.penaltyCap, IQ_METHOD.penaltyPerStandardDeviation * standardDeviation);
}

/** Mean and sample standard deviation of a list of scores (for tests and examples). */
export function summarizeScores(scores: readonly number[]): ScoreSample {
  const n = scores.length;
  if (n === 0) return { n, mean: null, standardDeviation: null };
  const mean = scores.reduce((sum, s) => sum + s, 0) / n;
  if (n < 2) return { n, mean, standardDeviation: null };
  const variance = scores.reduce((sum, s) => sum + (s - mean) ** 2, 0) / (n - 1);
  return { n, mean, standardDeviation: Math.sqrt(variance) };
}

export function computeCricketIq(sample: ScoreSample): CricketIq {
  const n = sample.n;
  const decisionsNeeded = Math.max(0, IQ_METHOD.minimumDecisions - n);
  if (n === 0 || sample.mean === null) {
    return { status: 'no_evaluations', score: null, confidence: null, evaluatedDecisions: 0, decisionsNeeded, components: null, ceiling: ceilingFor(0) };
  }
  const sd = sample.standardDeviation ?? 0;
  const adjusted = adjustedMean(n, sample.mean);
  const penalty = consistencyPenalty(sd);
  const unrounded = clamp(adjusted - penalty, 0, IQ_METHOD.maxScore);
  const confidence = confidenceFor(n);
  const shown = n >= IQ_METHOD.minimumDecisions;
  return {
    status: shown && confidence ? confidence : 'insufficient',
    score: shown ? Math.round(unrounded) : null,
    confidence: shown ? confidence : null,
    evaluatedDecisions: n,
    decisionsNeeded,
    components: {
      mean: round2(sample.mean),
      standardDeviation: round2(sd),
      adjustedMean: round2(adjusted),
      consistencyPenalty: round2(penalty),
      unrounded: round2(unrounded),
    },
    ceiling: ceilingFor(n),
  };
}

export const IQ_DIMENSIONS = [
  { key: 'statisticalReasoning', label: 'Statistical reasoning' },
  { key: 'tacticalUnderstanding', label: 'Tactical understanding' },
  { key: 'riskAssessment', label: 'Risk assessment' },
  { key: 'decisionJustification', label: 'Decision justification' },
] as const;

export type IqDimensionKey = (typeof IQ_DIMENSIONS)[number]['key'];

export interface DimensionAnalysis {
  /** 'insufficient' below the minimum sample; 'balanced' when the gap is small. */
  status: 'no_evaluations' | 'insufficient' | 'balanced' | 'varied';
  strongest: IqDimensionKey[];
  weakest: IqDimensionKey[];
  /** Best minus worst average, out of 25. */
  gap: number | null;
}

/** Strongest / weakest rubric areas from per-dimension averages (0–25). Ties list every tied dimension. */
export function analyzeDimensions(n: number, averages: Record<IqDimensionKey, number | null>): DimensionAnalysis {
  if (n === 0) return { status: 'no_evaluations', strongest: [], weakest: [], gap: null };
  const values = IQ_DIMENSIONS.map((d) => ({ key: d.key, value: averages[d.key] ?? 0 }));
  const max = Math.max(...values.map((v) => v.value));
  const min = Math.min(...values.map((v) => v.value));
  const gap = round2(max - min);
  if (n < IQ_METHOD.minimumDecisions) return { status: 'insufficient', strongest: [], weakest: [], gap };
  if (gap < IQ_METHOD.dimensionGap) return { status: 'balanced', strongest: [], weakest: [], gap };
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  return {
    status: 'varied',
    strongest: values.filter((v) => near(v.value, max)).map((v) => v.key),
    weakest: values.filter((v) => near(v.value, min)).map((v) => v.key),
    gap,
  };
}
