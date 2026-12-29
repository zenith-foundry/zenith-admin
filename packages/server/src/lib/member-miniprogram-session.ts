import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { miniprogramAccounts, miniprogramUsers } from '../db/schema';
import { exactTenantCondition } from './tenant';
import { getMemberSession } from './member-session-manager';

export type MiniprogramMemberSession = { userId: number; version: number };

export async function isMiniprogramMemberSessionCurrent(payload: {
  memberId: number;
  tenantId?: number | null;
  jti?: string;
  miniprogramSession?: MiniprogramMemberSession | null;
}): Promise<boolean> {
  const source = payload.miniprogramSession;
  if (!source) {
    if (source === null || !payload.jti) return true;
    // 旧令牌只能从在线会话识别小程序来源，识别到时要求重新登录以补齐来源和版本。
    try {
      return (await getMemberSession(payload.jti))?.browser !== '微信小程序';
    } catch {
      return true;
    }
  }
  const [binding] = await db
    .select({ id: miniprogramUsers.id })
    .from(miniprogramUsers)
    .innerJoin(miniprogramAccounts, eq(miniprogramUsers.accountId, miniprogramAccounts.id))
    .where(
      and(
        eq(miniprogramUsers.id, source.userId),
        eq(miniprogramUsers.sessionVersion, source.version),
        eq(miniprogramUsers.memberId, payload.memberId),
        eq(miniprogramUsers.status, 'active'),
        eq(miniprogramAccounts.status, 'enabled'),
        exactTenantCondition(miniprogramUsers.tenantId, payload.tenantId ?? null),
        exactTenantCondition(miniprogramAccounts.tenantId, payload.tenantId ?? null),
      ),
    )
    .limit(1);
  return !!binding;
}
