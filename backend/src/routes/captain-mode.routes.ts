import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../middleware/error-handler.js';
import {
  getChallengeDetail,
  getParticipantDecision,
  listChallengeSummaries,
  submitChallengeDecision,
} from '../services/captain-mode/challenges.service.js';
import { getParticipantEvaluation, requestEvaluation } from '../services/ai-coach/evaluation.service.js';
import { getCaptainComparison } from '../services/captain-mode/comparison.service.js';
import { participantFrom } from './participant.js';
import { paginate, pagination, parseQuery, parseWith, uuidParam, withDatabase } from './query.js';

/**
 * Captain Mode: historical bowler-selection challenges and locked decisions.
 *
 * Participant: an anonymous, browser-generated UUID sent in the
 * X-Participant-Id header. It is not authentication; it only identifies "the
 * same browser" so a challenge can be submitted once and the locked decision
 * shown again later.
 *
 * Nothing here reads deliveries. The AI Reasoning Coach reads only the
 * evaluation_inputs view. actual_decisions is read ONLY by the Captain vs You
 * comparison (GET /decisions/:id/comparison), and only for the requesting
 * participant's own locked AND evaluated decision. No other endpoint (challenge
 * list or detail, decision reads, evaluation) returns the captain's choice.
 */
export const captainModeRouter = Router();

export { PARTICIPANT_HEADER } from './participant.js';
const MAX_REASONING_LENGTH = 4000;

const decisionBody = z
  .object({
    bowlerId: z.uuid({ message: 'must be a UUID' }),
    reasoning: z
      .string({ message: 'is required' })
      .trim()
      .min(1, { message: 'explain your decision' })
      .max(MAX_REASONING_LENGTH, { message: `must be at most ${MAX_REASONING_LENGTH} characters` }),
  })
  .strict();

captainModeRouter.get('/challenges', async (req, res) => {
  const q = parseQuery(
    {
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(50).default(20),
    },
    req.query,
  );
  const participantId = participantFrom(req, false);
  const result = await withDatabase((db) =>
    listChallengeSummaries(db, { ...paginate(q.page, q.pageSize), participantId }),
  );
  res.json({ data: result.rows, pagination: pagination(q.page, q.pageSize, result.total) });
});

captainModeRouter.get('/challenges/:id', async (req, res) => {
  const { id } = parseWith(uuidParam, req.params);
  parseQuery({}, req.query);
  const participantId = participantFrom(req, false);
  const challenge = await withDatabase((db) => getChallengeDetail(db, id, participantId));
  if (!challenge) throw new HttpError(404, 'CHALLENGE_NOT_FOUND', 'Challenge not found');
  res.json({ data: challenge });
});

captainModeRouter.post('/challenges/:id/decisions', async (req, res) => {
  const { id } = parseWith(uuidParam, req.params);
  parseQuery({}, req.query);
  const participantId = participantFrom(req, true);
  if (!req.is('application/json')) {
    throw new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the decision as application/json');
  }
  const body = parseWith(decisionBody, req.body ?? {});
  const decision = await withDatabase((db) =>
    submitChallengeDecision(db, { challengeId: id, participantId, bowlerId: body.bowlerId, reasoning: body.reasoning }),
  );
  res.status(201).json({ data: decision });
});

captainModeRouter.get('/decisions/:id', async (req, res) => {
  const { id } = parseWith(uuidParam, req.params);
  parseQuery({}, req.query);
  const participantId = participantFrom(req, true);
  const decision = await withDatabase((db) => getParticipantDecision(db, id, participantId));
  if (!decision) throw new HttpError(404, 'DECISION_NOT_FOUND', 'Decision not found');
  res.json({ data: decision });
});

// ── AI Reasoning Coach ──────────────────────────────────────────────────────
// Evaluates the participant's own LOCKED decision once. 201 = evaluated now,
// 200 = an evaluation already existed (no model call). Failures store nothing.
captainModeRouter.post('/decisions/:id/evaluate', async (req, res) => {
  const { id } = parseWith(uuidParam, req.params);
  parseQuery({}, req.query);
  const participantId = participantFrom(req, true);
  if (req.body !== undefined && (typeof req.body !== 'object' || req.body === null || Object.keys(req.body).length > 0)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'This endpoint takes no request body');
  }
  const result = await withDatabase((db) => requestEvaluation(db, { decisionId: id, participantId }));
  res.status(result.created ? 201 : 200).json({ data: result.evaluation });
});

captainModeRouter.get('/decisions/:id/evaluation', async (req, res) => {
  const { id } = parseWith(uuidParam, req.params);
  parseQuery({}, req.query);
  const participantId = participantFrom(req, true);
  const evaluation = await withDatabase((db) => getParticipantEvaluation(db, id, participantId));
  res.json({ data: evaluation });
});

// ── Captain vs You ──────────────────────────────────────────────────────────
// The real captain's choice, compared with the participant's own decision.
// Requires a locked, evaluated decision; never returns what happened next.
captainModeRouter.get('/decisions/:id/comparison', async (req, res) => {
  const { id } = parseWith(uuidParam, req.params);
  parseQuery({}, req.query);
  const participantId = participantFrom(req, true);
  const comparison = await withDatabase((db) => getCaptainComparison(db, { decisionId: id, participantId }));
  res.set('Cache-Control', 'private, no-store');
  res.json({ data: comparison });
});
