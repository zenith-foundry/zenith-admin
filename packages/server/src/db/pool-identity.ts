import { randomBytes } from 'node:crypto';
import { config } from '../config';

export const databaseRole = config.roles?.worker ? (config.roles.api ? 'all' : 'worker') : 'api';

// PID can repeat across containers. Keep the whole name within PostgreSQL's 63-byte limit.
export const businessPoolInstanceId = randomBytes(12).toString('base64url');
export const businessPoolApplicationName = `zenith-${databaseRole}-${process.pid}-${businessPoolInstanceId}-${config.database.maxConnections}`;

export function parseBusinessPoolApplicationName(name: string) {
  const match = /^zenith-(api|worker|all)-([1-9]\d*)-([\w-]{16})-([1-9]\d*)$/.exec(name);
  if (!match) return null;
  const [, role, pid, instanceId, limit] = match;
  const processId = Number(pid);
  const poolLimit = Number(limit);
  if (!Number.isSafeInteger(processId) || !Number.isSafeInteger(poolLimit)) return null;
  return { role: role as typeof databaseRole, processId, instanceId, poolLimit };
}
