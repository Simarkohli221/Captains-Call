import type { Request } from 'express';
import { z } from 'zod';
import { HttpError } from '../middleware/error-handler.js';

/**
 * Participant: an anonymous, browser-generated UUID sent in the
 * X-Participant-Id header. It is not authentication; it only identifies "the
 * same browser". Every query that returns participant data filters by it.
 */
export const PARTICIPANT_HEADER = 'x-participant-id';

const participantSchema = z.uuid({ message: 'must be a UUID' });

export function participantFrom(req: Request, required: true): string;
export function participantFrom(req: Request, required: false): string | null;
export function participantFrom(req: Request, required: boolean): string | null {
  const raw = req.get(PARTICIPANT_HEADER);
  if (raw === undefined || raw.trim() === '') {
    if (required) throw new HttpError(400, 'PARTICIPANT_REQUIRED', `${PARTICIPANT_HEADER} header: required`);
    return null;
  }
  const result = participantSchema.safeParse(raw.trim());
  if (!result.success) throw new HttpError(400, 'VALIDATION_ERROR', `${PARTICIPANT_HEADER} header: must be a UUID`);
  return result.data.toLowerCase();
}
