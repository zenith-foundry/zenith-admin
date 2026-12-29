import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { withDbScope } from '../../db/scope';
import { config } from '../../config';
import {
  memberLevels,
  memberLoginLogs,
  memberPointAccounts,
  memberWallets,
  members,
  miniprogramUsers,
  mpFans,
} from '../../db/schema';
import type { MemberRow, MiniprogramAccountRow, MiniprogramUserRow } from '../../db/schema';
import { code2Session, getMiniProgramPhone } from '../../lib/wechat';
import { isSandboxAccount } from '../../lib/wechat/sandbox';
import { mapWechatError } from '../../lib/wechat-error';
import { exactTenantCondition } from '../../lib/tenant';
import { grantMemberRefresh, registerMemberSession } from '../../lib/member-session-manager';
import { truncateVarchar } from '../../lib/sanitize';
import type { MiniprogramLoginResult, MiniprogramPublicLoginInput } from '@zenith/shared/miniprogram';
import { getMiniprogramAccountForPublic } from './miniprogram-account.service';
import { assertMiniprogramMemberMode, MINIPROGRAM_SANDBOX_MEMBER_SOURCE } from './miniprogram-user.service';
import { issueMemberTokens } from '../member/member-auth.service';
import logger from '../../lib/logger';

type LoginClientInfo = {
  ip: string;
  ua: string;
};

function memberIdentifier(member: {
  id: number;
  phone?: string | null;
  username?: string | null;
  email?: string | null;
}) {
  return member.phone || member.username || member.email || `member-${member.id}`;
}

function assertMemberActive(member: MemberRow): void {
  if (member.status === 'banned') throw new HTTPException(403, { message: '账号已被封禁' });
  if (member.status === 'inactive') throw new HTTPException(403, { message: '账号未激活，请联系客服' });
}

async function defaultMemberLevelId(tenantId: number | null): Promise<number | null> {
  const [level] = await db
    .select({ id: memberLevels.id })
    .from(memberLevels)
    .where(and(eq(memberLevels.status, 'enabled'), exactTenantCondition(memberLevels.tenantId, tenantId)))
    .orderBy(asc(memberLevels.level))
    .limit(1);
  return level?.id ?? null;
}

async function findUserByOpenid(account: MiniprogramAccountRow, openid: string): Promise<MiniprogramUserRow | null> {
  const [row] = await db
    .select()
    .from(miniprogramUsers)
    .where(
      and(
        eq(miniprogramUsers.accountId, account.id),
        eq(miniprogramUsers.openid, openid),
        exactTenantCondition(miniprogramUsers.tenantId, account.tenantId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function upsertLoginUser(
  account: MiniprogramAccountRow,
  input: MiniprogramPublicLoginInput,
  session: { openid: string; unionid: string | null },
  phone: string | null,
): Promise<{ user: MiniprogramUserRow; isNewUser: boolean }> {
  const now = new Date();
  const existing = await findUserByOpenid(account, session.openid);
  if (!existing) {
    const [inserted] = await db
      .insert(miniprogramUsers)
      .values({
        accountId: account.id,
        openid: session.openid,
        unionid: session.unionid,
        phone,
        nickname: input.nickname ?? null,
        avatarUrl: input.avatarUrl ?? null,
        status: 'active',
        lastLoginAt: now,
        lastActiveAt: now,
        tenantId: account.tenantId,
      })
      .returning();
    return { user: inserted, isNewUser: true };
  }
  if (existing.status === 'blacklisted') throw new HTTPException(403, { message: '该小程序用户已被拉黑' });
  const patch: Partial<typeof miniprogramUsers.$inferInsert> = {
    lastLoginAt: now,
    lastActiveAt: now,
  };
  if (phone !== null) patch.phone = phone;
  if (session.unionid && !existing.unionid) patch.unionid = session.unionid;
  if (input.nickname !== undefined) patch.nickname = input.nickname;
  if (input.avatarUrl !== undefined) patch.avatarUrl = input.avatarUrl;
  const [updated] = await db
    .update(miniprogramUsers)
    .set(patch)
    .where(and(eq(miniprogramUsers.id, existing.id), exactTenantCondition(miniprogramUsers.tenantId, account.tenantId)))
    .returning();
  return { user: updated, isNewUser: false };
}

async function findMemberByPhone(phone: string, tenantId: number | null): Promise<MemberRow | null> {
  const [row] = await db
    .select()
    .from(members)
    .where(and(eq(members.phone, phone), isNull(members.deletedAt), exactTenantCondition(members.tenantId, tenantId)))
    .limit(1);
  return row ?? null;
}

async function findMemberByUnionid(unionid: string, tenantId: number | null): Promise<MemberRow | null> {
  const [fan] = await db
    .select({ memberId: mpFans.memberId })
    .from(mpFans)
    .where(
      and(eq(mpFans.unionid, unionid), isNotNull(mpFans.memberId), exactTenantCondition(mpFans.tenantId, tenantId)),
    )
    .orderBy(asc(mpFans.id))
    .limit(1);
  if (!fan?.memberId) return null;
  return findBoundMember(fan.memberId, tenantId);
}

async function findBoundMember(memberId: number, tenantId: number | null): Promise<MemberRow | null> {
  const [member] = await db
    .select()
    .from(members)
    .where(and(eq(members.id, memberId), isNull(members.deletedAt), exactTenantCondition(members.tenantId, tenantId)))
    .limit(1);
  return member ?? null;
}

async function createMemberForUser(
  account: MiniprogramAccountRow,
  user: MiniprogramUserRow,
  sandbox: boolean,
): Promise<MemberRow> {
  const levelId = await defaultMemberLevelId(account.tenantId);
  const nickname = truncateVarchar(user.nickname?.trim() || '微信小程序用户', 32) ?? '微信小程序用户';
  return db.transaction(async (tx) => {
    const [member] = await tx
      .insert(members)
      .values({
        nickname,
        avatar: user.avatarUrl ?? null,
        phone: sandbox ? null : (user.phone ?? null),
        status: 'active',
        levelId,
        registerSource: sandbox ? MINIPROGRAM_SANDBOX_MEMBER_SOURCE : 'wechat_miniprogram',
        tenantId: account.tenantId,
      })
      .returning();
    await tx.insert(memberPointAccounts).values({ memberId: member.id });
    await tx.insert(memberWallets).values({ memberId: member.id });
    const [bound] = await tx
      .update(miniprogramUsers)
      .set({ memberId: member.id })
      .where(
        and(
          eq(miniprogramUsers.id, user.id),
          isNull(miniprogramUsers.memberId),
          exactTenantCondition(miniprogramUsers.tenantId, account.tenantId),
        ),
      )
      .returning();
    if (!bound) throw new HTTPException(409, { message: '小程序用户绑定会员冲突，请重试' });
    return member;
  });
}

/**
 * 小程序登录：code2session → 用户 upsert → 手机号 / unionid 合并会员 → 自动建会员 → 签发会员令牌。
 * 公开接口无登录上下文，账号 id 由小程序端配置传入。
 */
export async function loginMiniprogramUser(
  accountId: number,
  input: MiniprogramPublicLoginInput,
  client: LoginClientInfo,
): Promise<MiniprogramLoginResult> {
  const account = await getMiniprogramAccountForPublic(accountId);
  if (!account) throw new HTTPException(404, { message: '小程序账号不存在' });
  if (account.status === 'disabled') throw new HTTPException(400, { message: '小程序账号已停用' });
  const sandbox = isSandboxAccount(account);
  if (sandbox && !config.isDevelopment) throw new HTTPException(403, { message: '演示登录仅在开发环境开放' });

  const credential = {
    id: account.id,
    appId: account.appId,
    appSecret: account.appSecret,
    scope: 'miniprogram' as const,
  };
  let session;
  try {
    session = await code2Session(credential, input.code);
  } catch (err) {
    return mapWechatError(err);
  }
  let phone: string | null = null;
  if (input.phoneCode && !sandbox) {
    try {
      phone = await getMiniProgramPhone(credential, input.phoneCode);
    } catch (err) {
      return mapWechatError(err);
    }
  }

  return withDbScope(
    account.tenantId === null ? { mode: 'tenantless' } : { mode: 'tenant', tenantId: account.tenantId },
    () => completeMiniprogramLogin(account, input, client, session, phone, sandbox),
  );
}

async function completeMiniprogramLogin(
  account: MiniprogramAccountRow,
  input: MiniprogramPublicLoginInput,
  client: LoginClientInfo,
  session: { openid: string; unionid: string | null },
  phone: string | null,
  sandbox: boolean,
): Promise<MiniprogramLoginResult> {
  const { user, isNewUser } = await upsertLoginUser(account, input, session, phone);
  if (input.scene) {
    try {
      const { incrementMiniprogramQrcodeScan } = await import('./miniprogram-qrcode.service');
      await incrementMiniprogramQrcodeScan(account.id, account.tenantId, input.scene);
    } catch (err) {
      logger.warn({ err, accountId: account.id }, '小程序码扫码计数更新失败');
    }
  }
  const effectivePhone = phone ?? user.phone ?? null;

  let member: MemberRow | null = null;
  let isNewMember = false;
  if (user.memberId) {
    member = await findBoundMember(user.memberId, account.tenantId);
    if (!member) throw new HTTPException(403, { message: '已绑定会员不可用，请联系管理员' });
  }
  if (!sandbox && !member && user.unionid) {
    member = await findMemberByUnionid(user.unionid, account.tenantId);
  }
  if (!sandbox && !member && effectivePhone) {
    member = await findMemberByPhone(effectivePhone, account.tenantId);
  }
  if (member) {
    assertMiniprogramMemberMode(sandbox, member.registerSource);
    assertMemberActive(member);
    if (user.memberId !== member.id) {
      const [bound] = await db
        .update(miniprogramUsers)
        .set({ memberId: member.id })
        .where(
          and(
            eq(miniprogramUsers.id, user.id),
            isNull(miniprogramUsers.memberId),
            exactTenantCondition(miniprogramUsers.tenantId, account.tenantId),
          ),
        )
        .returning({ id: miniprogramUsers.id });
      if (!bound) throw new HTTPException(409, { message: '小程序用户绑定会员冲突，请重试' });
    }
  } else {
    if (!account.autoCreateMember) {
      throw new HTTPException(403, {
        message: '当前小程序账号未开启自动创建会员，请先绑定已有会员手机号或联系管理员',
      });
    }
    member = await createMemberForUser(account, user, sandbox);
    isNewMember = true;
  }

  const identifier = memberIdentifier(member);
  const tenantId = member.tenantId ?? null;
  const { accessToken, refreshToken, tokenId } = await issueMemberTokens(
    { id: member.id, identifier, tenantId },
    { userId: user.id, version: user.sessionVersion },
  );
  const now = new Date();
  await Promise.all([
    registerMemberSession({
      tokenId,
      memberId: member.id,
      identifier,
      nickname: member.nickname,
      tenantId,
      ip: client.ip,
      location: null,
      browser: '微信小程序',
      os: '微信',
      loginAt: now,
    }),
    grantMemberRefresh(tokenId),
    db
      .update(members)
      .set({ lastLoginAt: now, lastLoginIp: truncateVarchar(client.ip, 64) })
      .where(and(eq(members.id, member.id), exactTenantCondition(members.tenantId, tenantId))),
    db.insert(memberLoginLogs).values({
      memberId: member.id,
      ip: truncateVarchar(client.ip, 64),
      location: null,
      browser: '微信小程序',
      os: '微信',
      userAgent: truncateVarchar(client.ua, 512),
      status: 'success',
      message: '小程序登录',
    }),
  ]);

  return {
    accessToken,
    refreshToken,
    member: { id: member.id, nickname: member.nickname },
    openid: session.openid,
    isNewUser,
    isNewMember,
  };
}
