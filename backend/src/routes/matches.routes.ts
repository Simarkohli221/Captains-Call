import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../middleware/error-handler.js';
import { getMatchDetail } from '../db/repositories/match-detail.repository.js';
import {
  MATCH_SORTS,
  getMatchFilterOptions,
  listMatches,
  type MatchSort,
} from '../db/repositories/matches.repository.js';
import {
  formatSchema,
  isoDate,
  paginate,
  pagination,
  paginationSchema,
  parseQuery,
  parseWith,
  uuidParam,
  withDatabase,
} from './query.js';

/** Read-only match listing (historical Cricsheet matches). */
export const matchesRouter = Router();

const sortKeys = Object.keys(MATCH_SORTS) as [MatchSort, ...MatchSort[]];
const text = z.string().trim().min(1).max(100);

matchesRouter.get('/', async (req, res) => {
  const q = parseQuery(
    {
      ...paginationSchema,
      search: z.string().trim().min(2).max(100).optional(),
      format: formatSchema.optional(),
      team: text.optional(),
      competition: text.optional(),
      season: text.optional(),
      gender: z.enum(['male', 'female']).optional(),
      teamType: z.enum(['international', 'club']).optional(),
      dataset: z.string().regex(/^[a-z0-9]{2,10}$/, 'must be a Cricsheet dataset key').optional(),
      playerId: z.uuid({ message: 'must be a UUID' }).optional(),
      from: isoDate.optional(),
      to: isoDate.optional(),
      sort: z.enum(sortKeys).default('date'),
    },
    req.query,
  );
  if (q.from && q.to && q.from > q.to) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'from: must not be after `to`');
  }
  const result = await withDatabase((db) =>
    listMatches(db, {
      search: q.search,
      format: q.format,
      team: q.team,
      competition: q.competition,
      season: q.season,
      gender: q.gender,
      teamType: q.teamType,
      dataset: q.dataset,
      playerId: q.playerId,
      from: q.from,
      to: q.to,
      sort: q.sort,
      order: q.order ?? (q.sort === 'date' ? 'desc' : 'asc'),
      ...paginate(q.page, q.pageSize),
    }),
  );
  res.json({ data: result.rows, pagination: pagination(q.page, q.pageSize, result.total) });
});

/** Filter values that occur in the data (competitions, teams, formats, date range). */
matchesRouter.get('/filters', async (req, res) => {
  parseQuery({}, req.query);
  const options = await withDatabase((db) => getMatchFilterOptions(db));
  res.json({ data: options });
});

/** One match: details, squads, innings summaries and scorecards from ball-by-ball data. */
matchesRouter.get('/:id', async (req, res) => {
  const { id } = parseWith(uuidParam, req.params);
  parseQuery({}, req.query);
  const detail = await withDatabase((db) => getMatchDetail(db, id));
  if (!detail) throw new HttpError(404, 'MATCH_NOT_FOUND', 'Match not found');
  res.json({ data: detail });
});
