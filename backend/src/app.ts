import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import { captainModeRouter } from './routes/captain-mode.routes.js';
import { cricketIqRouter } from './routes/cricket-iq.routes.js';
import { healthRouter } from './routes/health.routes.js';
import { matchesRouter } from './routes/matches.routes.js';
import { overviewRouter } from './routes/overview.routes.js';
import { playersRouter } from './routes/players.routes.js';
import { errorHandler, notFoundHandler } from './middleware/error-handler.js';

/**
 * Builds the Express application without binding a port,
 * so it can be started by server.ts or exercised directly in tests.
 */
export function createApp(): Express {
  const app = express();

  app.set('trust proxy', 1); // Render/Vercel sit behind a single proxy hop.
  app.use(helmet());
  app.use(cors({ origin: env.CORS_ORIGINS }));
  app.use(express.json({ limit: '100kb' }));

  app.use('/api/health', healthRouter);
  app.use('/api/players', playersRouter);
  app.use('/api/matches', matchesRouter);
  app.use('/api/overview', overviewRouter);
  app.use('/api/captain-mode', captainModeRouter);
  app.use('/api/cricket-iq', cricketIqRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
