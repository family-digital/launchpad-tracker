import { createHash, randomBytes } from 'node:crypto';

/** A new row's id: 12 hex characters. */
export const newId = () => randomBytes(6).toString('hex');

/** A secret's SHA-256, as stored in its place: a session's token, the agent's key. */
export const hashToken = (token) => createHash('sha256').update(token).digest('hex');
