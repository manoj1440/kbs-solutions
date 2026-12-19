import type { Actor } from './actor';

/**
 * Why a call failed, in words a Telecaller or Manager can act on. The stored reason is the provider's own text and can name
 * hosts and settings, so only the Admin reads it. Applied when reading, so earlier calls are covered too.
 */
export function callFailureText(actor: Pick<Actor, 'role'>, reason: string | null): string | null {
  if (!reason || actor.role === 'ADMIN') return reason;
  const who = reason.includes('(agent phone)') ? "The Telecaller's phone" : "The customer's phone";
  if (reason.startsWith('EXOTEL_BUSY')) return `${who} was busy.`;
  if (reason.startsWith('EXOTEL_NO-ANSWER')) return `${who} was not answered.`;
  if (reason.startsWith('EXOTEL_CANCELED')) return 'The call was cancelled before it was answered.';
  return 'The call could not be connected. If this keeps happening, tell your Manager or Admin.';
}

/** The same for a recording that was not stored. */
export const recordingFailureText = (actor: Pick<Actor, 'role'>, reason: string | null): string | null => (!reason || actor.role === 'ADMIN' ? reason : 'The recording could not be saved.');
