import { Router, type Response } from 'express';
import { z } from 'zod';
import {
  getCaptainComparisonHistory,
  getCricketIqHistory,
  getCricketIqSummary,
} from '../services/cricket-iq/cricket-iq.service.js';
import { participantFrom } from './participant.js';
import { paginate, pagination, parseQuery, withDatabase } from './query.js';

/**
 * Cricket IQ: the requesting participant's OWN decision-making profile.
 * Every endpoint requires X-Participant-Id and every query filters by it; no
 * endpoint accepts another participant's id or returns anyone else's data.
 * Read-only (except the first-reveal timestamp of the comparison history,
 * exactly like Captain vs You) and never calls the AI model.
 */
export const cricketIqRouter = Router();

const noStore = (res: Response) => res.set('Cache-Control', 'private, no-store');

cricketIqRouter.get('/summary', async (req, res) => {
  parseQuery({}, req.query);
  const participantId = participantFrom(req, true);
  const summary = await withDatabase((db) => getCricketIqSummary(db, participantId));
  noStore(res);
  res.json({ data: summary });
});

cricketIqRouter.get('/decisions', async (req, res) => {
  const q = parseQuery(
    {
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(50).default(10),
    },
    req.query,
  );
  const participantId = participantFrom(req, true);
  const result = await withDatabase((db) => getCricketIqHistory(db, participantId, paginate(q.page, q.pageSize)));
  noStore(res);
  res.json({ data: result.rows, pagination: pagination(q.page, q.pageSize, result.total) });
});

cricketIqRouter.get('/comparisons', async (req, res) => {
  parseQuery({}, req.query);
  const participantId = participantFrom(req, true);
  const rows = await withDatabase((db) => getCaptainComparisonHistory(db, participantId));
  noStore(res);
  res.json({ data: rows });
});
