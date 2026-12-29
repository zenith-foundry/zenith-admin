import {
  miniprogramAccounts,
  miniprogramContentChecks,
  miniprogramKfSessions,
  miniprogramMessages,
  miniprogramNotifyBindings,
  miniprogramPrivacyGuides,
  miniprogramUsers,
  miniprogramSubscribeTemplates,
  miniprogramTesters,
  miniprogramVersions,
} from '../schema';
import { sql } from 'drizzle-orm';
import logger from '../../lib/logger';
import {
  SEED_MINIPROGRAM_ACCOUNTS,
  SEED_MINIPROGRAM_CONTENT_CHECKS,
  SEED_MINIPROGRAM_KF_SESSIONS,
  SEED_MINIPROGRAM_MESSAGES,
  SEED_MINIPROGRAM_NOTIFY_BINDINGS,
  SEED_MINIPROGRAM_PRIVACY_GUIDES,
  SEED_MINIPROGRAM_TESTERS,
  SEED_MINIPROGRAM_USERS,
  SEED_MINIPROGRAM_SUBSCRIBE_TEMPLATES,
  SEED_MINIPROGRAM_VERSIONS,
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

  // ─── 内容安全检测记录示例数据 ─────────────────────────────────────────────────
  await db
    .insert(miniprogramContentChecks)
    .overridingSystemValue()
    .values(
      SEED_MINIPROGRAM_CONTENT_CHECKS.map(
        ({ id, accountId, openid, scene, targetType, content, mediaUrl, result, label, traceId, errMsg }) => ({
          id,
          accountId,
          openid,
          scene,
          targetType,
          content: content ?? null,
          mediaUrl: mediaUrl ?? null,
          result,
          label: label ?? null,
          traceId: traceId ?? null,
          errMsg: errMsg ?? null,
        }),
      ),
    )
    .onConflictDoNothing();
  await db.execute(
    sql`SELECT setval('miniprogram_content_checks_id_seq', GREATEST((SELECT MAX(id) FROM miniprogram_content_checks), 1))`,
  );
  logger.info('  ✔ Miniprogram content checks seeded (onConflictDoNothing)');

  // ─── 客服会话与消息示例数据 ───────────────────────────────────────────────────
  await db
    .insert(miniprogramKfSessions)
    .overridingSystemValue()
    .values(
      SEED_MINIPROGRAM_KF_SESSIONS.map(({ id, accountId, openid, status, unreadCount, lastMessageAt }) => ({
        id,
        accountId,
        openid,
        status,
        unreadCount,
        lastMessageAt: lastMessageAt ? new Date(lastMessageAt) : null,
      })),
    )
    .onConflictDoNothing();
  await db.execute(
    sql`SELECT setval('miniprogram_kf_sessions_id_seq', GREATEST((SELECT MAX(id) FROM miniprogram_kf_sessions), 1))`,
  );
  logger.info('  ✔ Miniprogram kf sessions seeded (onConflictDoNothing)');

  await db
    .insert(miniprogramMessages)
    .overridingSystemValue()
    .values(
      SEED_MINIPROGRAM_MESSAGES.map(
        ({ id, accountId, sessionId, openid, direction, msgType, content, status, errMsg, createdAt }) => ({
          id,
          accountId,
          sessionId,
          openid,
          direction,
          msgType,
          content: content ?? null,
          status,
          errMsg: errMsg ?? null,
          createdAt: new Date(createdAt),
        }),
      ),
    )
    .onConflictDoNothing();
  await db.execute(
    sql`SELECT setval('miniprogram_messages_id_seq', GREATEST((SELECT MAX(id) FROM miniprogram_messages), 1))`,
  );
  logger.info('  ✔ Miniprogram messages seeded (onConflictDoNothing)');

  // ─── 版本与体验成员示例数据 ───────────────────────────────────────────────────
  await db
    .insert(miniprogramVersions)
    .overridingSystemValue()
    .values(
      SEED_MINIPROGRAM_VERSIONS.map(
        ({
          id,
          accountId,
          version,
          description,
          auditId,
          auditStatus,
          auditReason,
          releaseStatus,
          grayPlan,
          submittedAt,
          auditedAt,
          releasedAt,
        }) => ({
          id,
          accountId,
          version,
          description: description ?? null,
          auditId: auditId ?? null,
          auditStatus,
          auditReason: auditReason ?? null,
          releaseStatus,
          grayPlan: grayPlan ?? null,
          submittedAt: submittedAt ? new Date(submittedAt) : null,
          auditedAt: auditedAt ? new Date(auditedAt) : null,
          releasedAt: releasedAt ? new Date(releasedAt) : null,
        }),
      ),
    )
    .onConflictDoNothing();
  await db.execute(
    sql`SELECT setval('miniprogram_versions_id_seq', GREATEST((SELECT MAX(id) FROM miniprogram_versions), 1))`,
  );
  logger.info('  ✔ Miniprogram versions seeded (onConflictDoNothing)');

  await db
    .insert(miniprogramTesters)
    .overridingSystemValue()
    .values(
      SEED_MINIPROGRAM_TESTERS.map(({ id, accountId, wechatId, remark }) => ({
        id,
        accountId,
        wechatId,
        remark: remark ?? null,
      })),
    )
    .onConflictDoNothing();
  await db.execute(
    sql`SELECT setval('miniprogram_testers_id_seq', GREATEST((SELECT MAX(id) FROM miniprogram_testers), 1))`,
  );
  logger.info('  ✔ Miniprogram testers seeded (onConflictDoNothing)');

  // ─── 通知绑定与隐私指引示例数据 ─────────────────────────────────────────────
  await db
    .insert(miniprogramNotifyBindings)
    .overridingSystemValue()
    .values(
      SEED_MINIPROGRAM_NOTIFY_BINDINGS.map(
        ({ id, accountId, eventKey, templateId, page, miniprogramState, dataMapping, status, remark }) => ({
          id,
          accountId,
          eventKey,
          templateId,
          page: page ?? null,
          miniprogramState,
          dataMapping,
          status,
          remark: remark ?? null,
        }),
      ),
    )
    .onConflictDoNothing();
  await db.execute(
    sql`SELECT setval('miniprogram_notify_bindings_id_seq', GREATEST((SELECT MAX(id) FROM miniprogram_notify_bindings), 1))`,
  );
  logger.info('  ✔ Miniprogram notify bindings seeded (onConflictDoNothing)');

  await db
    .insert(miniprogramPrivacyGuides)
    .overridingSystemValue()
    .values(
      SEED_MINIPROGRAM_PRIVACY_GUIDES.map(
        ({ id, accountId, version, title, content, collectedItems, contactInfo, published, publishedAt }) => ({
          id,
          accountId,
          version,
          title,
          content,
          collectedItems,
          contactInfo: contactInfo ?? null,
          published,
          publishedAt: publishedAt ? new Date(publishedAt) : null,
        }),
      ),
    )
    .onConflictDoNothing();
  await db.execute(
    sql`SELECT setval('miniprogram_privacy_guides_id_seq', GREATEST((SELECT MAX(id) FROM miniprogram_privacy_guides), 1))`,
  );
  logger.info('  ✔ Miniprogram privacy guides seeded (onConflictDoNothing)');
}
