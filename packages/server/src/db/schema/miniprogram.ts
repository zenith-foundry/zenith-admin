import {
  pgTable,
  pgEnum,
  varchar,
  integer,
  boolean,
  text,
  jsonb,
  smallint,
  uniqueIndex,
  index,
  type AnyPgColumn,
} from './pg-core';
import { sql } from 'drizzle-orm';
import { timestampColumns, idColumn, statusColumn, remarkColumn, timestamptz } from './common';
import { auditColumns, tenantIdColumn } from './core';
import { members } from './member';

// ─── 小程序管理（Miniprogram） ────────────────────────────────────────────────
// 微信小程序账号、用户、小程序码、订阅消息模板与发送记录。

export const miniprogramEncryptModeEnum = pgEnum('miniprogram_encrypt_mode', ['plaintext', 'compatible', 'safe']);
export const miniprogramUserStatusEnum = pgEnum('miniprogram_user_status', ['active', 'blacklisted']);
export const miniprogramQrcodeEnvEnum = pgEnum('miniprogram_qrcode_env', ['release', 'trial', 'develop']);
export const miniprogramSubscribeTemplateTypeEnum = pgEnum('miniprogram_subscribe_template_type', ['once', 'longterm']);
export const miniprogramSubscribeSendStatusEnum = pgEnum('miniprogram_subscribe_send_status', [
  'success',
  'failed',
  'pending',
]);
export const miniprogramContentCheckTargetEnum = pgEnum('miniprogram_content_check_target', [
  'text',
  'image',
  'audio',
  'video',
]);
export const miniprogramContentCheckResultEnum = pgEnum('miniprogram_content_check_result', [
  'pending',
  'pass',
  'review',
  'risky',
  'failed',
]);
export const miniprogramKfSessionStatusEnum = pgEnum('miniprogram_kf_session_status', ['open', 'closed']);
export const miniprogramMessageDirectionEnum = pgEnum('miniprogram_message_direction', ['in', 'out']);
export const miniprogramMessageTypeEnum = pgEnum('miniprogram_message_type', ['text', 'image', 'event']);
export const miniprogramMessageStatusEnum = pgEnum('miniprogram_message_status', ['received', 'sent', 'failed']);
export const miniprogramAuditStatusEnum = pgEnum('miniprogram_audit_status', [
  'none',
  'auditing',
  'pass',
  'reject',
  'cancelled',
]);
export const miniprogramReleaseStatusEnum = pgEnum('miniprogram_release_status', [
  'unreleased',
  'released',
  'gray',
  'rolled_back',
]);

export interface MiniprogramTemplateField {
  key: string;
  label: string;
}

export interface MiniprogramGrayPlan {
  grayPercentage: number;
  supportDebugerFirst?: boolean;
  supportExperiencerFirst?: boolean;
}

export const miniprogramAccounts = pgTable(
  'miniprogram_accounts',
  {
    id: idColumn(),
    name: varchar({ length: 100 }).notNull(),
    appId: varchar({ length: 64 }).notNull(),
    appSecret: varchar({ length: 128 }).notNull().default(''),
    originalId: varchar({ length: 100 }),
    category: varchar({ length: 100 }),
    token: varchar({ length: 64 }).notNull().default(''),
    encodingAesKey: varchar({ length: 64 }),
    encryptMode: miniprogramEncryptModeEnum().notNull().default('plaintext'),
    isDefault: boolean().notNull().default(false),
    autoCreateMember: boolean().notNull().default(false),
    contentCheckEnabled: boolean().notNull().default(false),
    onlineVersion: varchar({ length: 64 }),
    status: statusColumn(),
    remark: text(),
    tenantId: tenantIdColumn(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    index('miniprogram_accounts_tenant_idx').on(t.tenantId),
    uniqueIndex('miniprogram_accounts_tenant_appid_uq').on(sql`coalesce(${t.tenantId}, 0)`, t.appId),
    uniqueIndex('miniprogram_accounts_tenant_default_uq')
      .on(sql`coalesce(${t.tenantId}, 0)`)
      .where(sql`${t.isDefault}`),
  ],
);

export type MiniprogramAccountRow = typeof miniprogramAccounts.$inferSelect;
export type NewMiniprogramAccount = typeof miniprogramAccounts.$inferInsert;

export const miniprogramUsers = pgTable(
  'miniprogram_users',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    openid: varchar({ length: 64 }).notNull(),
    unionid: varchar({ length: 64 }),
    memberId: integer().references((): AnyPgColumn => members.id, { onDelete: 'set null' }),
    phone: varchar({ length: 32 }),
    nickname: varchar({ length: 128 }),
    avatarUrl: varchar({ length: 512 }),
    sex: smallint().notNull().default(0),
    city: varchar({ length: 64 }),
    province: varchar({ length: 64 }),
    country: varchar({ length: 64 }),
    language: varchar({ length: 16 }),
    status: miniprogramUserStatusEnum().notNull().default('active'),
    sessionVersion: integer().notNull().default(0),
    remark: remarkColumn(),
    lastLoginAt: timestamptz(),
    lastActiveAt: timestamptz(),
    tenantId: tenantIdColumn(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    uniqueIndex('miniprogram_users_account_openid_uq').on(t.accountId, t.openid),
    index('miniprogram_users_account_idx').on(t.accountId),
    index('miniprogram_users_member_idx').on(t.memberId),
    index('miniprogram_users_unionid_idx').on(t.unionid),
    index('miniprogram_users_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramUserRow = typeof miniprogramUsers.$inferSelect;
export type NewMiniprogramUser = typeof miniprogramUsers.$inferInsert;

export const miniprogramQrcodes = pgTable(
  'miniprogram_qrcodes',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    name: varchar({ length: 100 }).notNull(),
    scene: varchar({ length: 64 }).notNull(),
    page: varchar({ length: 256 }),
    envVersion: miniprogramQrcodeEnvEnum().notNull().default('release'),
    width: integer().notNull().default(430),
    scanCount: integer().notNull().default(0),
    tenantId: tenantIdColumn(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    uniqueIndex('miniprogram_qrcodes_account_scene_uq').on(t.accountId, t.scene),
    index('miniprogram_qrcodes_account_idx').on(t.accountId),
    index('miniprogram_qrcodes_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramQrcodeRow = typeof miniprogramQrcodes.$inferSelect;
export type NewMiniprogramQrcode = typeof miniprogramQrcodes.$inferInsert;

/** 小程序码图片二进制（base64 文本），与主表 1:1 分离避免列表读取大列 */
export const miniprogramQrcodeImages = pgTable(
  'miniprogram_qrcode_images',
  {
    id: idColumn(),
    qrcodeId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramQrcodes.id, { onDelete: 'cascade' }),
    base64: text().notNull(),
    contentType: varchar({ length: 64 }).notNull().default('image/png'),
    tenantId: tenantIdColumn(),
    ...timestampColumns(),
  },
  (t) => [
    uniqueIndex('miniprogram_qrcode_images_qrcode_uq').on(t.qrcodeId),
    index('miniprogram_qrcode_images_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramQrcodeImageRow = typeof miniprogramQrcodeImages.$inferSelect;
export type NewMiniprogramQrcodeImage = typeof miniprogramQrcodeImages.$inferInsert;

export const miniprogramSubscribeTemplates = pgTable(
  'miniprogram_subscribe_templates',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    templateId: varchar({ length: 128 }).notNull(),
    title: varchar({ length: 128 }).notNull(),
    type: miniprogramSubscribeTemplateTypeEnum().notNull().default('once'),
    fields: jsonb().$type<MiniprogramTemplateField[]>().notNull().default([]),
    status: statusColumn(),
    remark: remarkColumn(),
    tenantId: tenantIdColumn(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    uniqueIndex('miniprogram_subscribe_templates_account_template_uq').on(t.accountId, t.templateId),
    index('miniprogram_subscribe_templates_account_idx').on(t.accountId),
    index('miniprogram_subscribe_templates_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramSubscribeTemplateRow = typeof miniprogramSubscribeTemplates.$inferSelect;
export type NewMiniprogramSubscribeTemplate = typeof miniprogramSubscribeTemplates.$inferInsert;

export const miniprogramSubscribeSends = pgTable(
  'miniprogram_subscribe_sends',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    templateId: varchar({ length: 128 }).notNull(),
    openid: varchar({ length: 64 }).notNull(),
    page: varchar({ length: 256 }),
    data: jsonb().$type<Record<string, unknown>>(),
    dispatchKey: text(),
    status: miniprogramSubscribeSendStatusEnum().notNull(),
    errcode: integer(),
    errMsg: varchar({ length: 500 }),
    tenantId: tenantIdColumn(),
    createdAt: timestamptz().defaultNow().notNull(),
  },
  (t) => [
    index('miniprogram_subscribe_sends_account_idx').on(t.accountId),
    uniqueIndex('miniprogram_subscribe_sends_dispatch_key_uq').on(t.dispatchKey),
    index('miniprogram_subscribe_sends_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramSubscribeSendRow = typeof miniprogramSubscribeSends.$inferSelect;
export type NewMiniprogramSubscribeSend = typeof miniprogramSubscribeSends.$inferInsert;

export const miniprogramSubscribeConsents = pgTable(
  'miniprogram_subscribe_consents',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    openid: varchar({ length: 64 }).notNull(),
    templateId: varchar({ length: 128 }).notNull(),
    remainingCount: integer().notNull().default(0),
    grantedAt: timestamptz().defaultNow().notNull(),
    lastUsedAt: timestamptz(),
    tenantId: tenantIdColumn(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    uniqueIndex('miniprogram_subscribe_consents_account_openid_template_uq').on(t.accountId, t.openid, t.templateId),
    index('miniprogram_subscribe_consents_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramSubscribeConsentRow = typeof miniprogramSubscribeConsents.$inferSelect;
export type NewMiniprogramSubscribeConsent = typeof miniprogramSubscribeConsents.$inferInsert;

export const miniprogramContentChecks = pgTable(
  'miniprogram_content_checks',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    openid: varchar({ length: 64 }).notNull(),
    scene: integer().notNull().default(1),
    targetType: miniprogramContentCheckTargetEnum().notNull(),
    content: text(),
    mediaUrl: text(),
    result: miniprogramContentCheckResultEnum().notNull(),
    label: integer(),
    traceId: varchar({ length: 128 }),
    errMsg: varchar({ length: 500 }),
    callbackAt: timestamptz(),
    tenantId: tenantIdColumn(),
    ...timestampColumns(),
  },
  (t) => [
    index('miniprogram_content_checks_account_idx').on(t.accountId),
    index('miniprogram_content_checks_trace_idx').on(t.traceId),
    index('miniprogram_content_checks_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramContentCheckRow = typeof miniprogramContentChecks.$inferSelect;
export type NewMiniprogramContentCheck = typeof miniprogramContentChecks.$inferInsert;

export const miniprogramKfSessions = pgTable(
  'miniprogram_kf_sessions',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    openid: varchar({ length: 64 }).notNull(),
    status: miniprogramKfSessionStatusEnum().notNull().default('open'),
    unreadCount: integer().notNull().default(0),
    lastMessageAt: timestamptz(),
    tenantId: tenantIdColumn(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    uniqueIndex('miniprogram_kf_sessions_account_openid_uq').on(t.accountId, t.openid),
    index('miniprogram_kf_sessions_account_idx').on(t.accountId),
    index('miniprogram_kf_sessions_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramKfSessionRow = typeof miniprogramKfSessions.$inferSelect;
export type NewMiniprogramKfSession = typeof miniprogramKfSessions.$inferInsert;

export const miniprogramMessages = pgTable(
  'miniprogram_messages',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    sessionId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramKfSessions.id, { onDelete: 'cascade' }),
    openid: varchar({ length: 64 }).notNull(),
    direction: miniprogramMessageDirectionEnum().notNull(),
    inboundKey: text(),
    msgType: miniprogramMessageTypeEnum().notNull(),
    content: text(),
    status: miniprogramMessageStatusEnum().notNull(),
    errMsg: varchar({ length: 500 }),
    tenantId: tenantIdColumn(),
    createdAt: timestamptz().defaultNow().notNull(),
  },
  (t) => [
    index('miniprogram_messages_session_idx').on(t.sessionId),
    index('miniprogram_messages_account_idx').on(t.accountId),
    uniqueIndex('miniprogram_messages_account_inbound_key_uq').on(t.accountId, t.inboundKey),
    index('miniprogram_messages_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramMessageRow = typeof miniprogramMessages.$inferSelect;
export type NewMiniprogramMessage = typeof miniprogramMessages.$inferInsert;

export const miniprogramVersions = pgTable(
  'miniprogram_versions',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    version: varchar({ length: 64 }).notNull(),
    description: text(),
    auditId: varchar({ length: 64 }),
    auditStatus: miniprogramAuditStatusEnum().notNull().default('none'),
    auditReason: varchar({ length: 500 }),
    releaseStatus: miniprogramReleaseStatusEnum().notNull().default('unreleased'),
    grayPlan: jsonb().$type<MiniprogramGrayPlan | null>(),
    submittedAt: timestamptz(),
    auditedAt: timestamptz(),
    releasedAt: timestamptz(),
    tenantId: tenantIdColumn(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    uniqueIndex('miniprogram_versions_account_version_uq').on(t.accountId, t.version),
    index('miniprogram_versions_account_idx').on(t.accountId),
    index('miniprogram_versions_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramVersionRow = typeof miniprogramVersions.$inferSelect;
export type NewMiniprogramVersion = typeof miniprogramVersions.$inferInsert;

export const miniprogramTesters = pgTable(
  'miniprogram_testers',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    wechatId: varchar({ length: 128 }).notNull(),
    remark: remarkColumn(),
    tenantId: tenantIdColumn(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    uniqueIndex('miniprogram_testers_account_wechat_uq').on(t.accountId, t.wechatId),
    index('miniprogram_testers_account_idx').on(t.accountId),
    index('miniprogram_testers_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramTesterRow = typeof miniprogramTesters.$inferSelect;
export type NewMiniprogramTester = typeof miniprogramTesters.$inferInsert;

export interface MiniprogramStatsSummary {
  refDate: string;
  visitTotal: number;
  shareUser: number;
  imageUser: number;
  articleUser: number;
}

export interface MiniprogramStatsRetentionSeries {
  newUser: Array<{ key: string; value: number }>;
  activeUser: Array<{ key: string; value: number }>;
}

export interface MiniprogramStatsPageItem {
  pagePath: string;
  pv: number;
  uv: number;
  stayTime: number;
  sharePv: number;
  shareUv: number;
}

export interface MiniprogramPrivacyCollectedItem {
  key: string;
  label: string;
  purpose: string;
}

export const miniprogramNotifyBindings = pgTable(
  'miniprogram_notify_bindings',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    eventKey: varchar({ length: 128 }).notNull(),
    templateId: varchar({ length: 128 }).notNull(),
    page: varchar({ length: 256 }),
    miniprogramState: varchar({ length: 16 }).notNull().default('formal'),
    dataMapping: jsonb().$type<Record<string, string>>().notNull().default({}),
    status: statusColumn(),
    remark: remarkColumn(),
    tenantId: tenantIdColumn(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    uniqueIndex('miniprogram_notify_bindings_tenant_event_uq').on(sql`coalesce(${t.tenantId}, 0)`, t.eventKey),
    index('miniprogram_notify_bindings_account_idx').on(t.accountId),
    index('miniprogram_notify_bindings_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramNotifyBindingRow = typeof miniprogramNotifyBindings.$inferSelect;
export type NewMiniprogramNotifyBinding = typeof miniprogramNotifyBindings.$inferInsert;

export const miniprogramStatsSnapshots = pgTable(
  'miniprogram_stats_snapshots',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    startDate: varchar({ length: 8 }).notNull(),
    endDate: varchar({ length: 8 }).notNull(),
    summary: jsonb().$type<MiniprogramStatsSummary[]>().notNull().default([]),
    retention: jsonb().$type<MiniprogramStatsRetentionSeries>().notNull().default({ newUser: [], activeUser: [] }),
    pages: jsonb().$type<MiniprogramStatsPageItem[]>().notNull().default([]),
    fetchedAt: timestamptz().defaultNow().notNull(),
    tenantId: tenantIdColumn(),
    createdAt: timestamptz().defaultNow().notNull(),
  },
  (t) => [
    index('miniprogram_stats_snapshots_account_idx').on(t.accountId),
    index('miniprogram_stats_snapshots_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramStatsSnapshotRow = typeof miniprogramStatsSnapshots.$inferSelect;
export type NewMiniprogramStatsSnapshot = typeof miniprogramStatsSnapshots.$inferInsert;

export const miniprogramPrivacyGuides = pgTable(
  'miniprogram_privacy_guides',
  {
    id: idColumn(),
    accountId: integer()
      .notNull()
      .references((): AnyPgColumn => miniprogramAccounts.id, { onDelete: 'cascade' }),
    version: integer().notNull(),
    title: varchar({ length: 128 }).notNull(),
    content: text().notNull(),
    collectedItems: jsonb().$type<MiniprogramPrivacyCollectedItem[]>().notNull().default([]),
    contactInfo: varchar({ length: 256 }),
    published: boolean().notNull().default(false),
    publishedAt: timestamptz(),
    tenantId: tenantIdColumn(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    uniqueIndex('miniprogram_privacy_guides_account_version_uq').on(t.accountId, t.version),
    uniqueIndex('miniprogram_privacy_guides_account_published_uq')
      .on(t.accountId)
      .where(sql`${t.published}`),
    index('miniprogram_privacy_guides_tenant_idx').on(t.tenantId),
  ],
);

export type MiniprogramPrivacyGuideRow = typeof miniprogramPrivacyGuides.$inferSelect;
export type NewMiniprogramPrivacyGuide = typeof miniprogramPrivacyGuides.$inferInsert;
