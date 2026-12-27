import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { terminalSessions } from '../../db/schema';
import { isHostAgentEnabled, resizeHostAgentPty, type HostAgentConnection } from '../../lib/host-agent-client';
import { getHostAgentConnection } from '../../lib/host-exec';
import { attachHostAgentTerminalProcess } from '../../lib/host-agent-terminal';
import {
  NODE_ID,
  appendOutput,
  endSession,
  registerSession,
  releaseLocalSession,
  type ClientConn,
  type TerminalSession,
} from '../../lib/terminal-session-registry';

async function resolveConnectionForTarget(target: string): Promise<{ connection?: HostAgentConnection; ok: boolean }> {
  if (target.startsWith('ssh:')) return { ok: false };
  if (target.startsWith('host:')) {
    const id = Number(target.slice('host:'.length));
    if (!Number.isSafeInteger(id) || id <= 0) return { ok: false };
    const host = await getHostAgentConnection(id);
    return host ? { connection: host.connection, ok: true } : { ok: false };
  }
  if (target.startsWith('docker-exec:') || target === 'db-psql' || target.startsWith('db-psql:') || target) {
    if (!isHostAgentEnabled()) return { ok: false };
    return { ok: true };
  }
  return { ok: false };
}

/**
 * 跨 API 实例重连终端：从终端会话表恢复元数据，向 Agent 按 sessionKey 重新 attach，
 * 并重新登记到本进程会话注册表。仅支持经 Host Agent 承载的会话。
 */
export async function restoreTerminalSessionFromDb(input: {
  sessionId: string;
  userId: number;
  username: string;
  tenantId: number | null;
  ws: ClientConn;
}): Promise<TerminalSession | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.sessionId)) return null;
  const rows = await db
    .select()
    .from(terminalSessions)
    .where(
      and(
        eq(terminalSessions.id, input.sessionId),
        eq(terminalSessions.userId, input.userId),
        inArray(terminalSessions.state, ['active', 'detached']),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const target = await resolveConnectionForTarget(row.target);
  if (!target.ok) return null;

  let sessionRef: TerminalSession | null = null;
  let live = false;
  let exitedEarly = false;
  const pendingOutput: string[] = [];
  let processRef: Awaited<ReturnType<typeof attachHostAgentTerminalProcess>> | null = null;
  try {
    processRef = await attachHostAgentTerminalProcess({
      sessionKey: input.sessionId,
      ...(target.connection ? { connection: target.connection } : {}),
      cols: row.cols,
      rows: row.rows,
      onData: (data) => {
        if (sessionRef) {
          appendOutput(sessionRef, data);
          if (live) {
            try {
              sessionRef.currentWs?.send(JSON.stringify({ type: 'terminal:output', data }));
            } catch {
              /* ignore */
            }
          }
        } else {
          pendingOutput.push(data);
        }
      },
      onExit: () => {
        const session = sessionRef;
        if (!session) {
          exitedEarly = true;
          return;
        }
        try {
          session.currentWs?.send(JSON.stringify({ type: 'terminal:exit' }));
          session.currentWs?.close(1000, 'Process exited');
        } catch {
          /* ignore */
        }
        endSession(session.sessionId, 'process_exited');
      },
    });
  } catch {
    return null;
  }
  if (exitedEarly) {
    processRef.detach?.();
    return null;
  }
  const session = registerSession({
    sessionId: input.sessionId,
    process: processRef,
    currentWs: input.ws,
    userId: row.userId,
    username: input.username,
    tenantId: row.tenantId,
    kind: row.kind,
    target: row.target,
    label: row.label,
    clientIp: row.clientIp,
  });
  if (!session) {
    processRef.detach?.();
    return null;
  }
  sessionRef = session;
  session.cols = row.cols;
  session.rows = row.rows;
  for (const data of pendingOutput) appendOutput(session, data);
  try {
    const claimed = await db
      .update(terminalSessions)
      .set({
        nodeId: NODE_ID,
        state: 'active',
        cols: row.cols,
        rows: row.rows,
        lastActivityAt: new Date(),
      })
      .where(
        and(
          eq(terminalSessions.id, input.sessionId),
          eq(terminalSessions.userId, input.userId),
          inArray(terminalSessions.state, ['active', 'detached']),
        ),
      )
      .returning({ id: terminalSessions.id });
    if (claimed.length === 0) {
      releaseLocalSession(input.sessionId);
      return null;
    }
  } catch {
    releaseLocalSession(input.sessionId);
    return null;
  }
  void resizeHostAgentPty(input.sessionId, row.cols, row.rows, target.connection).catch(() => undefined);
  live = true;
  return session;
}
