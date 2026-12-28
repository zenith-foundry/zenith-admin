export interface PresenceSessionLike {
  readonly lastActiveAt: Date;
}

/**
 * 汇总当前页用户的最晚活跃时间：有全量快照时按页内用户过滤，否则使用按主体索引批量读取的当前页会话。
 * 返回 Map<userId, 最晚活跃时间>，键集合同时表示用户是否在线。
 */
export function buildUserOnlinePresence(
  userIds: readonly number[],
  onlineSnapshot: ReadonlyArray<PresenceSessionLike & { userId: number }> | null,
  pageSessions: ReadonlyMap<number, readonly PresenceSessionLike[]> | null,
): Map<number, Date> {
  const latest = new Map<number, Date>();
  const wanted = new Set(userIds);
  const collect = (userId: number, sessions: readonly PresenceSessionLike[]) => {
    if (!wanted.has(userId)) return;
    for (const session of sessions) {
      const prev = latest.get(userId);
      if (!prev || session.lastActiveAt.getTime() > prev.getTime()) latest.set(userId, session.lastActiveAt);
    }
  };
  if (onlineSnapshot) {
    const grouped = new Map<number, PresenceSessionLike[]>();
    for (const session of onlineSnapshot) {
      const list = grouped.get(session.userId);
      if (list) list.push(session);
      else grouped.set(session.userId, [session]);
    }
    for (const [userId, sessions] of grouped) collect(userId, sessions);
  } else if (pageSessions) {
    for (const [userId, sessions] of pageSessions) collect(userId, sessions);
  }
  return latest;
}
