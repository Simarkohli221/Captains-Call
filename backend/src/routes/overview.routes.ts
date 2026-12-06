import { Router } from 'express';
import { getOverview, type Overview } from '../db/repositories/overview.repository.js';
import { parseQuery, withDatabase } from './query.js';

/** Platform-wide counts for the dashboard. Data only changes when the pipeline runs. */
export const overviewRouter = Router();

const CACHE_MS = 60_000;
let cached: { value: Overview; expires: number } | null = null;

overviewRouter.get('/', async (req, res) => {
  parseQuery({}, req.query);
  if (!cached || cached.expires < Date.now()) {
    cached = { value: await withDatabase((db) => getOverview(db)), expires: Date.now() + CACHE_MS };
  }
  res.json({ data: cached.value });
});

/** For tests: forget the cached overview. */
export function clearOverviewCache(): void {
  cached = null;
}
