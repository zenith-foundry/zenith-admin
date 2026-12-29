import { relations } from 'drizzle-orm';
import { tenants } from '../core';
import { members } from '../member';
import {
  miniprogramAccounts,
  miniprogramQrcodeImages,
  miniprogramQrcodes,
  miniprogramSubscribeConsents,
  miniprogramSubscribeSends,
  miniprogramSubscribeTemplates,
  miniprogramUsers,
} from '../miniprogram';

export const miniprogramAccountsRelations = relations(miniprogramAccounts, ({ one, many }) => ({
  tenant: one(tenants, { fields: [miniprogramAccounts.tenantId], references: [tenants.id] }),
  users: many(miniprogramUsers),
  qrcodes: many(miniprogramQrcodes),
  subscribeTemplates: many(miniprogramSubscribeTemplates),
  subscribeSends: many(miniprogramSubscribeSends),
  subscribeConsents: many(miniprogramSubscribeConsents),
}));

export const miniprogramUsersRelations = relations(miniprogramUsers, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramUsers.accountId],
    references: [miniprogramAccounts.id],
  }),
  member: one(members, { fields: [miniprogramUsers.memberId], references: [members.id] }),
  tenant: one(tenants, { fields: [miniprogramUsers.tenantId], references: [tenants.id] }),
}));

export const miniprogramQrcodesRelations = relations(miniprogramQrcodes, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramQrcodes.accountId],
    references: [miniprogramAccounts.id],
  }),
  image: one(miniprogramQrcodeImages, {
    fields: [miniprogramQrcodes.id],
    references: [miniprogramQrcodeImages.qrcodeId],
  }),
  tenant: one(tenants, { fields: [miniprogramQrcodes.tenantId], references: [tenants.id] }),
}));

export const miniprogramQrcodeImagesRelations = relations(miniprogramQrcodeImages, ({ one }) => ({
  qrcode: one(miniprogramQrcodes, {
    fields: [miniprogramQrcodeImages.qrcodeId],
    references: [miniprogramQrcodes.id],
  }),
  tenant: one(tenants, { fields: [miniprogramQrcodeImages.tenantId], references: [tenants.id] }),
}));

export const miniprogramSubscribeTemplatesRelations = relations(miniprogramSubscribeTemplates, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramSubscribeTemplates.accountId],
    references: [miniprogramAccounts.id],
  }),
  tenant: one(tenants, { fields: [miniprogramSubscribeTemplates.tenantId], references: [tenants.id] }),
}));

export const miniprogramSubscribeSendsRelations = relations(miniprogramSubscribeSends, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramSubscribeSends.accountId],
    references: [miniprogramAccounts.id],
  }),
  tenant: one(tenants, { fields: [miniprogramSubscribeSends.tenantId], references: [tenants.id] }),
}));

export const miniprogramSubscribeConsentsRelations = relations(miniprogramSubscribeConsents, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramSubscribeConsents.accountId],
    references: [miniprogramAccounts.id],
  }),
  tenant: one(tenants, { fields: [miniprogramSubscribeConsents.tenantId], references: [tenants.id] }),
}));
