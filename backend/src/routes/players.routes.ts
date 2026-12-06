import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../middleware/error-handler.js';
import {
  MATCHUP_SORTS,
  PLAYER_SORTS,
  getPlayer,
  getPlayerStatistics,
  listMatchups,
  listPlayers,
  type MatchupSort,
  type PlayerSort,
} from '../db/repositories/players.repository.js';
import {
  formatSchema,
  paginate,
  pagination,
  paginationSchema,
  parseQuery,
  parseWith,
  uuidParam,
  withDatabase,
} from './query.js';

/**
 * Read-only player APIs. Statistics are pre-computed from Cricsheet
 * ball-by-ball data by the pipeline and cover only the imported matches.
 */
export const playersRouter = Router();

const sortKeys = Object.keys(PLAYER_SORTS) as [PlayerSort, ...PlayerSort[]];
const matchupSortKeys = Object.keys(MATCHUP_SORTS) as [MatchupSort, ...MatchupSort[]];

const notFound = () => new HttpError(404, 'PLAYER_NOT_FOUND', 'Player not found');

playersRouter.get('/', async (req, res) => {
  const q = parseQuery(
    {
      ...paginationSchema,
      search: z.string().trim().min(2).max(100).optional(),
      country: z.string().trim().min(1).max(100).optional(),
      format: formatSchema.default('t20'),
      sort: z.enum(sortKeys).default('name'),
    },
    req.query,
  );
  const order = q.order ?? (q.sort === 'name' ? 'asc' : 'desc');
  const result = await withDatabase((db) =>
    listPlayers(db, {
      format: q.format,
      search: q.search,
      country: q.country,
      sort: q.sort,
      order,
      ...paginate(q.page, q.pageSize),
    }),
  );
  res.json({ data: result.rows, pagination: pagination(q.page, q.pageSize, result.total) });
});

playersRouter.get('/:id', async (req, res) => {
  const { id } = parseWith(uuidParam, req.params);
  const { format } = parseQuery({ format: formatSchema.default('t20') }, req.query);
  const player = await withDatabase((db) => getPlayer(db, id, format));
  if (!player) throw notFound();
  res.json({ data: player });
});

playersRouter.get('/:id/statistics', async (req, res) => {
  const { id } = parseWith(uuidParam, req.params);
  const { format } = parseQuery({ format: formatSchema.default('t20') }, req.query);
  const { player, statistics } = await withDatabase(async (db) => ({
    player: await getPlayer(db, id, format),
    statistics: await getPlayerStatistics(db, id, format),
  }));
  if (!player) throw notFound();
  if (!statistics) {
    throw new HttpError(404, 'STATISTICS_NOT_FOUND', `No ${format} statistics for this player`);
  }
  res.json({ data: { player: { id: player.id, name: player.name, country: player.country }, ...statistics } });
});

playersRouter.get('/:id/matchups', async (req, res) => {
  const { id } = parseWith(uuidParam, req.params);
  const q = parseQuery(
    {
      ...paginationSchema,
      role: z.enum(['batter', 'bowler']).default('batter'),
      format: formatSchema.default('t20'),
      opponentId: z.uuid({ message: 'must be a UUID' }).optional(),
      minBalls: z.coerce.number().int().min(0).max(10000).default(0),
      sort: z.enum(matchupSortKeys).default('balls'),
    },
    req.query,
  );
  const result = await withDatabase(async (db) => {
    const player = await getPlayer(db, id, q.format);
    if (!player) return null;
    return listMatchups(db, {
      playerId: id,
      role: q.role,
      format: q.format,
      opponentId: q.opponentId,
      minBalls: q.minBalls,
      sort: q.sort,
      order: q.order ?? 'desc',
      ...paginate(q.page, q.pageSize),
    });
  });
  if (!result) throw notFound();
  res.json({ data: result.rows, pagination: pagination(q.page, q.pageSize, result.total) });
});
