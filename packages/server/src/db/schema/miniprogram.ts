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
export const miniprogramSubscribeSendStatusEnum = pgEnum('miniprogram_subscribe_send_status', ['success', 'failed']);

export interface MiniprogramTemplateField {
  key: string;
  label: string;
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
    status: miniprogramSubscribeSendStatusEnum().notNull(),
    errcode: integer(),
    errMsg: varchar({ length: 500 }),
    tenantId: tenantIdColumn(),
    createdAt: timestamptz().defaultNow().notNull(),
  },
  (t) => [
    index('miniprogram_subscribe_sends_account_idx').on(t.accountId),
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
