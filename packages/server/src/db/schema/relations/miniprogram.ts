import { relations } from 'drizzle-orm';
import { tenants } from '../core';
import { members } from '../member';
import {
  miniprogramAccounts,
  miniprogramContentChecks,
  miniprogramKfSessions,
  miniprogramMessages,
  miniprogramNotifyBindings,
  miniprogramPrivacyGuides,
  miniprogramQrcodeImages,
  miniprogramQrcodes,
  miniprogramSubscribeConsents,
  miniprogramSubscribeSends,
  miniprogramSubscribeTemplates,
  miniprogramStatsSnapshots,
  miniprogramTesters,
  miniprogramUsers,
  miniprogramVersions,
} from '../miniprogram';

export const miniprogramAccountsRelations = relations(miniprogramAccounts, ({ one, many }) => ({
  tenant: one(tenants, { fields: [miniprogramAccounts.tenantId], references: [tenants.id] }),
  users: many(miniprogramUsers),
  qrcodes: many(miniprogramQrcodes),
  subscribeTemplates: many(miniprogramSubscribeTemplates),
  subscribeSends: many(miniprogramSubscribeSends),
  subscribeConsents: many(miniprogramSubscribeConsents),
  contentChecks: many(miniprogramContentChecks),
  kfSessions: many(miniprogramKfSessions),
  messages: many(miniprogramMessages),
  versions: many(miniprogramVersions),
  testers: many(miniprogramTesters),
  notifyBindings: many(miniprogramNotifyBindings),
  statsSnapshots: many(miniprogramStatsSnapshots),
  privacyGuides: many(miniprogramPrivacyGuides),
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

export const miniprogramContentChecksRelations = relations(miniprogramContentChecks, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramContentChecks.accountId],
    references: [miniprogramAccounts.id],
  }),
  tenant: one(tenants, { fields: [miniprogramContentChecks.tenantId], references: [tenants.id] }),
}));

export const miniprogramKfSessionsRelations = relations(miniprogramKfSessions, ({ one, many }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramKfSessions.accountId],
    references: [miniprogramAccounts.id],
  }),
  messages: many(miniprogramMessages),
  tenant: one(tenants, { fields: [miniprogramKfSessions.tenantId], references: [tenants.id] }),
}));

export const miniprogramMessagesRelations = relations(miniprogramMessages, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramMessages.accountId],
    references: [miniprogramAccounts.id],
  }),
  session: one(miniprogramKfSessions, {
    fields: [miniprogramMessages.sessionId],
    references: [miniprogramKfSessions.id],
  }),
  tenant: one(tenants, { fields: [miniprogramMessages.tenantId], references: [tenants.id] }),
}));

export const miniprogramVersionsRelations = relations(miniprogramVersions, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramVersions.accountId],
    references: [miniprogramAccounts.id],
  }),
  tenant: one(tenants, { fields: [miniprogramVersions.tenantId], references: [tenants.id] }),
}));

export const miniprogramTestersRelations = relations(miniprogramTesters, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramTesters.accountId],
    references: [miniprogramAccounts.id],
  }),
  tenant: one(tenants, { fields: [miniprogramTesters.tenantId], references: [tenants.id] }),
}));

export const miniprogramNotifyBindingsRelations = relations(miniprogramNotifyBindings, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramNotifyBindings.accountId],
    references: [miniprogramAccounts.id],
  }),
  tenant: one(tenants, { fields: [miniprogramNotifyBindings.tenantId], references: [tenants.id] }),
}));

export const miniprogramStatsSnapshotsRelations = relations(miniprogramStatsSnapshots, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramStatsSnapshots.accountId],
    references: [miniprogramAccounts.id],
  }),
  tenant: one(tenants, { fields: [miniprogramStatsSnapshots.tenantId], references: [tenants.id] }),
}));

export const miniprogramPrivacyGuidesRelations = relations(miniprogramPrivacyGuides, ({ one }) => ({
  account: one(miniprogramAccounts, {
    fields: [miniprogramPrivacyGuides.accountId],
    references: [miniprogramAccounts.id],
  }),
  tenant: one(tenants, { fields: [miniprogramPrivacyGuides.tenantId], references: [tenants.id] }),
}));
