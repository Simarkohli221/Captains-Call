import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  IQ_METHOD,
  analyzeDimensions,
  ceilingFor,
  computeCricketIq,
  confidenceFor,
  summarizeScores,
} from '../src/services/cricket-iq/scoring.js';

const iqOf = (scores: number[]) => computeCricketIq(summarizeScores(scores));

describe('Cricket IQ scoring (pure)', () => {
  it('uses the approved settings', () => {
    assert.equal(IQ_METHOD.priorWeight, 2);
    assert.equal(IQ_METHOD.neutralPrior, 50);
    assert.equal(IQ_METHOD.penaltyPerStandardDeviation, 0.25);
    assert.equal(IQ_METHOD.penaltyCap, 10);
    assert.equal(IQ_METHOD.minimumDecisions, 3);
  });

  describe('worked examples from the design', () => {
    it('one decision of 98: insufficient, no IQ (it would only be 66)', () => {
      const iq = iqOf([98]);
      assert.equal(iq.status, 'insufficient');
      assert.equal(iq.score, null);
      assert.equal(iq.confidence, null);
      assert.equal(iq.decisionsNeeded, 2);
      assert.deepEqual(iq.components, { mean: 98, standardDeviation: 0, adjustedMean: 66, consistencyPenalty: 0, unrounded: 66 });
    });

    it('80, 85, 90 → 70, provisional', () => {
      const iq = iqOf([80, 85, 90]);
      assert.equal(iq.score, 70);
      assert.equal(iq.status, 'provisional');
      assert.deepEqual(iq.components, { mean: 85, standardDeviation: 5, adjustedMean: 71, consistencyPenalty: 1.25, unrounded: 69.75 });
    });

    it('100, 20, 100 (erratic) → 54, penalty capped at 10', () => {
      const iq = iqOf([100, 20, 100]);
      assert.equal(iq.score, 54);
      assert.equal(iq.components!.adjustedMean, 64);
      assert.equal(iq.components!.standardDeviation, 46.19);
      assert.equal(iq.components!.consistencyPenalty, 10);
    });

    it('73, 74, 73 (same average, consistent) → 64: ten points above the erratic profile', () => {
      const iq = iqOf([73, 74, 73]);
      assert.equal(iq.score, 64);
      assert.equal(iq.components!.consistencyPenalty, 0.14);
      assert.equal(iq.score! - iqOf([100, 20, 100]).score!, 10);
    });

    it('nine decisions of 90 → 83, high confidence', () => {
      const iq = iqOf(Array(9).fill(90));
      assert.equal(iq.score, 83);
      assert.equal(iq.status, 'high');
      assert.equal(iq.components!.unrounded, 82.73);
    });

    it('nine perfect decisions → 91, the theoretical maximum with nine challenges', () => {
      assert.equal(iqOf(Array(9).fill(100)).score, 91);
      assert.equal(ceilingFor(9), 91);
      assert.equal(ceilingFor(3), 80);
      assert.equal(ceilingFor(5), 86);
      assert.equal(ceilingFor(0), 50);
      assert.equal(iqOf(Array(9).fill(100)).ceiling, 91);
    });
  });

  describe('sample size and confidence', () => {
    it('no evaluations', () => {
      const iq = computeCricketIq({ n: 0, mean: null, standardDeviation: null });
      assert.equal(iq.status, 'no_evaluations');
      assert.equal(iq.score, null);
      assert.equal(iq.components, null);
      assert.equal(iq.decisionsNeeded, 3);
    });

    it('two decisions are still insufficient; three are enough', () => {
      assert.equal(iqOf([90, 90]).status, 'insufficient');
      assert.equal(iqOf([90, 90]).score, null);
      assert.equal(iqOf([90, 90, 90]).status, 'provisional');
      assert.equal(iqOf([90, 90, 90]).decisionsNeeded, 0);
    });

    it('confidence bands: 3–4 provisional, 5–7 medium, 8+ high', () => {
      assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 12].map(confidenceFor), [
        null, null, 'provisional', 'provisional', 'medium', 'medium', 'medium', 'high', 'high', 'high',
      ]);
      assert.equal(iqOf([60, 60, 60, 60, 60]).status, 'medium');
      assert.equal(iqOf(Array(8).fill(60)).status, 'high');
    });
  });

  describe('edge cases', () => {
    it('all zeros and all hundreds stay in range', () => {
      assert.equal(iqOf([0, 0, 0, 0, 0]).score, 14);
      assert.equal(iqOf([100, 100, 100]).score, 80);
    });

    it('clamps at 0 and rounds halves up', () => {
      assert.equal(computeCricketIq({ n: 20, mean: 1, standardDeviation: 40 }).score, 0);
      assert.equal(computeCricketIq({ n: 3, mean: 82.5, standardDeviation: 0 }).components!.unrounded, 69.5);
      assert.equal(computeCricketIq({ n: 3, mean: 82.5, standardDeviation: 0 }).score, 70);
    });

    it('the penalty is 0.25 × SD and never more than 10', () => {
      assert.equal(computeCricketIq({ n: 4, mean: 70, standardDeviation: 20 }).components!.consistencyPenalty, 5);
      assert.equal(computeCricketIq({ n: 4, mean: 70, standardDeviation: 40 }).components!.consistencyPenalty, 10);
      assert.equal(computeCricketIq({ n: 4, mean: 70, standardDeviation: 90 }).components!.consistencyPenalty, 10);
    });

    it('is deterministic and independent of order', () => {
      assert.deepEqual(iqOf([90, 40, 75, 62]), iqOf([62, 75, 40, 90]));
      assert.deepEqual(iqOf([90, 40, 75, 62]), iqOf([90, 40, 75, 62]));
    });

    it('is recalculated, not cumulative: a weaker new decision lowers it', () => {
      const before = iqOf([90, 90, 90]).score!;
      const after = iqOf([90, 90, 90, 40]).score!;
      assert.ok(after < before, `${after} < ${before}`);
      assert.ok(iqOf([60, 60, 60, 95]).score! > iqOf([60, 60, 60]).score!);
    });

    it('takes only scores: nothing about text, length or the captain can influence it', async () => {
      // The function signature is (n, mean, standardDeviation): that is the whole input.
      const source = (await readFile(new URL('../src/services/cricket-iq/scoring.ts', import.meta.url), 'utf8'))
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      assert.doesNotMatch(source,/reasoning_?text|\.length\b.*reason|actual|outcome|captain|deliver/i);
    });
  });

  describe('strongest and weakest areas', () => {
    const avg = (s: number, t: number, r: number, j: number) => ({
      statisticalReasoning: s, tacticalUnderstanding: t, riskAssessment: r, decisionJustification: j,
    });

    it('needs at least three evaluations', () => {
      assert.equal(analyzeDimensions(0, avg(0, 0, 0, 0)).status, 'no_evaluations');
      assert.equal(analyzeDimensions(2, avg(20, 10, 15, 15)).status, 'insufficient');
      assert.deepEqual(analyzeDimensions(2, avg(20, 10, 15, 15)).strongest, []);
    });

    it('names strongest and weakest, including ties', () => {
      const a = analyzeDimensions(3, avg(20, 12, 20, 15));
      assert.equal(a.status, 'varied');
      assert.deepEqual(a.strongest, ['statisticalReasoning', 'riskAssessment']);
      assert.deepEqual(a.weakest, ['tacticalUnderstanding']);
      assert.equal(a.gap, 8);
    });

    it('reports a balanced profile when the gap is under 1.5 points', () => {
      const a = analyzeDimensions(5, avg(18, 17, 17.5, 18.4));
      assert.equal(a.status, 'balanced');
      assert.deepEqual(a.strongest, []);
      assert.equal(analyzeDimensions(5, avg(18, 16.5, 17, 17)).status, 'varied');
    });
  });
});
