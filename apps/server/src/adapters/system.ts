import { randomUUID } from 'node:crypto';
import type { Clock, Ids } from '../ports.js';

export const systemClock: Clock = { now: () => new Date() };
export const cryptoIds: Ids = { uuid: randomUUID };
