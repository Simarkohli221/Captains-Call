/**
 * Anonymous Captain Mode participant id.
 *
 * A random UUID generated in this browser and kept in local storage, sent as
 * the X-Participant-Id header. It is not an account or a login: it only lets
 * the API stop this browser from submitting twice for the same challenge and
 * show its locked decisions again. Clearing site data starts a new participant.
 */

const STORAGE_KEY = 'captains-call.participant-id';
let fallback: string | null = null;

function newId(): string {
  return crypto.randomUUID();
}

export function getParticipantId(): string {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && /^[0-9a-f-]{36}$/i.test(stored)) return stored;
    const id = newId();
    localStorage.setItem(STORAGE_KEY, id);
    return id;
  } catch {
    // Storage blocked (private mode, disabled cookies): keep one id for this page session.
    fallback ??= newId();
    return fallback;
  }
}

export function participantHeaders(): Record<string, string> {
  return { 'X-Participant-Id': getParticipantId() };
}
