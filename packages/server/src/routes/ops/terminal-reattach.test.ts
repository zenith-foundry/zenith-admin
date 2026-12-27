import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  claimResult: [{ id: 'x' }] as Array<{ id: string }>,
  updates: [] as Array<Record<string, unknown>>,
  selectCalls: 0,
  attachInput: null as null | {
    onData: (data: string) => void;
    onExit: () => void;
    sessionKey: string;
  },
  attachImpl: null as null | ((input: { onData: (data: string) => void; onExit: () => void }) => Promise<unknown>),
  detach: vi.fn(),
}));

vi.mock('drizzle-orm', () => ({
  and: (...args: unknown[]) => ({ op: 'and', args }),
  eq: (...args: unknown[]) => ({ op: 'eq', args }),
  inArray: (...args: unknown[]) => ({ op: 'in', args }),
}));

vi.mock('../../db', () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            mocks.selectCalls += 1;
            return mocks.rows;
          },
        }),
      }),
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => {
        mocks.updates.push(values);
        return {
          where: () => ({
            returning: async () => mocks.claimResult,
          }),
        };
      },
    }),
  },
}));

vi.mock('../../db/schema', () => ({
  terminalSessions: { id: 'id', userId: 'userId', state: 'state' },
}));

vi.mock('../../lib/host-agent-client', () => ({
  isHostAgentEnabled: () => true,
  resizeHostAgentPty: vi.fn(async () => undefined),
}));

vi.mock('../../lib/host-exec', () => ({
  getHostAgentConnection: vi.fn(async () => null),
}));

vi.mock('../../lib/host-agent-terminal', () => ({
  attachHostAgentTerminalProcess: vi.fn(
    async (input: { onData: (data: string) => void; onExit: () => void; sessionKey: string }) => {
      mocks.attachInput = input;
      if (mocks.attachImpl) return mocks.attachImpl(input);
      return { write: vi.fn(), resize: vi.fn(), kill: vi.fn(), detach: mocks.detach };
    },
  ),
}));

import { NODE_ID, acquireOwnedSession, endSession, type ClientConn } from '../../lib/terminal-session-registry';
import { restoreTerminalSessionFromDb } from './terminal-reattach';

const SESSION_ID = '019b0000-7000-7000-8000-000000000001';

function makeWs(): ClientConn & { sent: string[] } {
  const sent: string[] = [];
  return {
    sent,
    send: (data) => sent.push(data),
    close: () => undefined,
  };
}

function row(): Record<string, unknown> {
  return {
    id: SESSION_ID,
    userId: 1,
    tenantId: null,
    kind: 'local',
    target: 'bash',
    label: 'bash',
    clientIp: '127.0.0.1',
    cols: 120,
    rows: 40,
    state: 'detached',
  };
}

describe('restoreTerminalSessionFromDb', () => {
  beforeEach(() => {
    mocks.rows = [];
    mocks.claimResult = [{ id: SESSION_ID }];
    mocks.updates = [];
    mocks.selectCalls = 0;
    mocks.attachInput = null;
    mocks.attachImpl = null;
    mocks.detach.mockClear();
  });

  afterEach(() => {
    endSession(SESSION_ID, 'process_exited');
  });

  it('ignores malformed session ids before touching the database', async () => {
    const session = await restoreTerminalSessionFromDb({
      sessionId: 'not-a-uuid',
      userId: 1,
      username: 'u',
      tenantId: null,
      ws: makeWs(),
    });
    expect(session).toBeNull();
    expect(mocks.selectCalls).toBe(0);
  });

  it('restores ownership, buffers replayed output, and marks the session active', async () => {
    mocks.rows = [row()];
    mocks.attachImpl = async (input) => {
      input.onData('replayed');
      return { write: vi.fn(), resize: vi.fn(), kill: vi.fn(), detach: mocks.detach };
    };
    const ws = makeWs();
    const session = await restoreTerminalSessionFromDb({
      sessionId: SESSION_ID,
      userId: 1,
      username: 'u',
      tenantId: null,
      ws,
    });
    expect(session).not.toBeNull();
    expect(acquireOwnedSession(SESSION_ID, 1)).toBe(session);
    expect(session?.outputBuffer).toBe('replayed');
    expect(session?.cols).toBe(120);
    expect(session?.rows).toBe(40);
    expect(ws.sent).toEqual([]);
    expect(mocks.attachInput?.sessionKey).toBe(SESSION_ID);
    expect(mocks.updates[0]).toMatchObject({
      nodeId: NODE_ID,
      state: 'active',
      cols: 120,
      rows: 40,
    });

    mocks.attachInput?.onData('live');
    expect(session?.outputBuffer).toBe('replayedlive');
    expect(ws.sent.some((message) => message.includes('live'))).toBe(true);
  });

  it('releases the local attachment when the ownership claim fails', async () => {
    mocks.rows = [row()];
    mocks.claimResult = [];
    const session = await restoreTerminalSessionFromDb({
      sessionId: SESSION_ID,
      userId: 1,
      username: 'u',
      tenantId: null,
      ws: makeWs(),
    });
    expect(session).toBeNull();
    expect(acquireOwnedSession(SESSION_ID, 1)).toBeNull();
    expect(mocks.detach).toHaveBeenCalledTimes(1);
  });

  it('returns null when the agent attachment rejects', async () => {
    mocks.rows = [row()];
    mocks.attachImpl = async () => {
      throw new Error('agent offline');
    };
    const session = await restoreTerminalSessionFromDb({
      sessionId: SESSION_ID,
      userId: 1,
      username: 'u',
      tenantId: null,
      ws: makeWs(),
    });
    expect(session).toBeNull();
    expect(mocks.updates).toEqual([]);
  });

  it('does not restore rows owned by another user or already terminal', async () => {
    mocks.rows = [];
    const session = await restoreTerminalSessionFromDb({
      sessionId: SESSION_ID,
      userId: 2,
      username: 'other',
      tenantId: null,
      ws: makeWs(),
    });
    expect(session).toBeNull();
    expect(mocks.attachInput).toBeNull();
  });
});
