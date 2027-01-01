import type {
  reportAssetTemplates,
  reportAssetUsageLogs,
  reportChatbiMessages,
  reportChatbiSessions,
  reportDeprecationNotices,
  reportDqAnomalies,
  reportDqRules,
  reportDqRuns,
  reportDqScores,
  reportEnvironments,
  reportEnvironmentPromotions,
  reportFillRecords,
  reportFillTemplates,
  reportMaterializationSnapshots,
  reportMetrics,
  reportPublishApprovals,
  reportQueryCostLogs,
  reportQueryQuotas,
  reportResourceAcls,
  reportResourceTransfers,
  reportSlaRules,
  reportSlaViolations,
} from './report-platform';

export type ReportMetricRow = typeof reportMetrics.$inferSelect;
export type NewReportMetric = typeof reportMetrics.$inferInsert;
export type ReportResourceAclRow = typeof reportResourceAcls.$inferSelect;
export type NewReportResourceAcl = typeof reportResourceAcls.$inferInsert;
export type ReportPublishApprovalRow = typeof reportPublishApprovals.$inferSelect;
export type NewReportPublishApproval = typeof reportPublishApprovals.$inferInsert;
export type ReportResourceTransferRow = typeof reportResourceTransfers.$inferSelect;
export type NewReportResourceTransfer = typeof reportResourceTransfers.$inferInsert;
export type ReportEnvironmentRow = typeof reportEnvironments.$inferSelect;
export type NewReportEnvironment = typeof reportEnvironments.$inferInsert;
export type ReportEnvironmentPromotionRow = typeof reportEnvironmentPromotions.$inferSelect;
export type NewReportEnvironmentPromotion = typeof reportEnvironmentPromotions.$inferInsert;
export type ReportDqRuleRow = typeof reportDqRules.$inferSelect;
export type NewReportDqRule = typeof reportDqRules.$inferInsert;
export type ReportDqRunRow = typeof reportDqRuns.$inferSelect;
export type ReportDqScoreRow = typeof reportDqScores.$inferSelect;
export type ReportDqAnomalyRow = typeof reportDqAnomalies.$inferSelect;
export type ReportMaterializationSnapshotRow = typeof reportMaterializationSnapshots.$inferSelect;
export type ReportQueryQuotaRow = typeof reportQueryQuotas.$inferSelect;
export type NewReportQueryQuota = typeof reportQueryQuotas.$inferInsert;
export type ReportQueryCostLogRow = typeof reportQueryCostLogs.$inferSelect;
export type ReportSlaRuleRow = typeof reportSlaRules.$inferSelect;
export type NewReportSlaRule = typeof reportSlaRules.$inferInsert;
export type ReportSlaViolationRow = typeof reportSlaViolations.$inferSelect;
export type ReportAssetUsageLogRow = typeof reportAssetUsageLogs.$inferSelect;
export type ReportDeprecationNoticeRow = typeof reportDeprecationNotices.$inferSelect;
export type NewReportDeprecationNotice = typeof reportDeprecationNotices.$inferInsert;
export type ReportAssetTemplateRow = typeof reportAssetTemplates.$inferSelect;
export type NewReportAssetTemplate = typeof reportAssetTemplates.$inferInsert;
export type ReportChatbiSessionRow = typeof reportChatbiSessions.$inferSelect;
export type NewReportChatbiSession = typeof reportChatbiSessions.$inferInsert;
export type ReportChatbiMessageRow = typeof reportChatbiMessages.$inferSelect;
export type ReportFillTemplateRow = typeof reportFillTemplates.$inferSelect;
export type NewReportFillTemplate = typeof reportFillTemplates.$inferInsert;
export type ReportFillRecordRow = typeof reportFillRecords.$inferSelect;
export type NewReportFillRecord = typeof reportFillRecords.$inferInsert;
