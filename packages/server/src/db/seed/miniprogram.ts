import { miniprogramAccounts, miniprogramUsers, miniprogramSubscribeTemplates } from '../schema';
import { sql } from 'drizzle-orm';
import logger from '../../lib/logger';
import {
  SEED_MINIPROGRAM_ACCOUNTS,
  SEED_MINIPROGRAM_USERS,
  SEED_MINIPROGRAM_SUBSCRIBE_TEMPLATES,
} from '@zenith/shared/seed';
import type { SeedContext } from './context';

export async function seedMiniprogram(ctx: SeedContext): Promise<void> {
  const { db } = ctx;

  // ─── 小程序账号示例数据（wxdemo 前缀走沙箱，可直接联调） ───────────────────────
  await db
    .insert(miniprogramAccounts)
    .overridingSystemValue()
    .values(
      SEED_MINIPROGRAM_ACCOUNTS.map(
        ({
          id,
          name,
          appId,
          appSecret,
          originalId,
          category,
          token,
          encodingAesKey,
          encryptMode,
          isDefault,
          autoCreateMember,
          contentCheckEnabled,
          status,
          remark,
        }) => ({
          id,
          name,
          appId,
          appSecret,
          originalId: originalId ?? null,
          category: category ?? null,
          token,
          encodingAesKey: encodingAesKey ?? null,
          encryptMode,
          isDefault,
          autoCreateMember,
          contentCheckEnabled,
          status,
          remark: remark ?? null,
        }),
      ),
    )
    .onConflictDoNothing();
  await db.execute(
    sql`SELECT setval('miniprogram_accounts_id_seq', GREATEST((SELECT MAX(id) FROM miniprogram_accounts), 1))`,
  );
  logger.info('  ✔ Miniprogram accounts seeded (onConflictDoNothing)');

  // ─── 小程序用户示例数据 ───────────────────────────────────────────────────────
  await db
    .insert(miniprogramUsers)
    .overridingSystemValue()
    .values(
      SEED_MINIPROGRAM_USERS.map(
        ({
          id,
          accountId,
          openid,
          unionid,
          memberId,
          phone,
          nickname,
          avatarUrl,
          sex,
          city,
          province,
          country,
          language,
          status,
          remark,
          lastLoginAt,
          lastActiveAt,
        }) => ({
          id,
          accountId,
          openid,
          unionid: unionid ?? null,
          memberId: memberId ?? null,
          phone: phone ?? null,
          nickname: nickname ?? null,
          avatarUrl: avatarUrl ?? null,
          sex,
          city: city ?? null,
          province: province ?? null,
          country: country ?? null,
          language: language ?? null,
          status,
          remark: remark ?? null,
          lastLoginAt: lastLoginAt ? new Date(lastLoginAt) : null,
          lastActiveAt: lastActiveAt ? new Date(lastActiveAt) : null,
        }),
      ),
    )
    .onConflictDoNothing();
  await db.execute(
    sql`SELECT setval('miniprogram_users_id_seq', GREATEST((SELECT MAX(id) FROM miniprogram_users), 1))`,
  );
  logger.info('  ✔ Miniprogram users seeded (onConflictDoNothing)');

  // ─── 订阅消息模板示例数据 ─────────────────────────────────────────────────────
  await db
    .insert(miniprogramSubscribeTemplates)
    .overridingSystemValue()
    .values(
      SEED_MINIPROGRAM_SUBSCRIBE_TEMPLATES.map(
        ({ id, accountId, templateId, title, type, fields, status, remark }) => ({
          id,
          accountId,
          templateId,
          title,
          type,
          fields,
          status,
          remark: remark ?? null,
        }),
      ),
    )
    .onConflictDoNothing();
  await db.execute(
    sql`SELECT setval('miniprogram_subscribe_templates_id_seq', GREATEST((SELECT MAX(id) FROM miniprogram_subscribe_templates), 1))`,
  );
  logger.info('  ✔ Miniprogram subscribe templates seeded (onConflictDoNothing)');
}
