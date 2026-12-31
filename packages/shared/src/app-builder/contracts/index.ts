import * as z from 'zod';
import { idParam, keywordQuery, paginated, paginationQuery, queryEnum } from '../../core/api-schemas';
import { naturalSyncCommand, syncCommand } from '../../core/command';
import { defineContract, op } from '../../core/contract';
import { asyncTaskSchema } from '../../tasks/contracts/async-tasks';
import { appBuilderChangeStepSummarySchema } from '../action-plan';
import {
  APP_BUILDER_ACTION_MODES,
  APP_BUILDER_CHANGE_STATUSES,
  APP_BUILDER_LIMITS,
  APP_BUILDER_VIEW_SORT_DIRECTIONS,
} from '../constants';
import {
  appBuilderDefinitionSchema,
  appBuilderFormSchema,
  appBuilderKeySchema,
  appBuilderLabelSchema,
  appBuilderModelSchema,
  appBuilderNavigationSchema,
  appBuilderPageSchema,
} from '../definition';
import { appBuilderWorkbenchDataSchema } from '../workbench';
import {
  appBuilderFormContextSchema,
  appBuilderFormSubmitSchema,
  appBuilderPackageSchema,
  appBuilderPackageBindingsSchema,
  appBuilderDeliverySchema,
  appBuilderPublicationInputSchema,
  appBuilderRecordValuesSchema,
  createAppBuilderRecordSchema,
  createAppBuilderAppSchema,
  decideAppBuilderChangeSchema,
  executeAppBuilderActionSchema,
  importAppBuilderPackageSchema,
  publishAppBuilderSchema,
  saveAppBuilderDraftSchema,
  stageAppBuilderPackageSchema,
  updateAppBuilderRecordSchema,
  validateAppBuilderDraftSchema,
} from '../validation';

export {
  appBuilderFormContextSchema,
  appBuilderFormSubmitSchema,
  appBuilderPackageSchema,
  createAppBuilderRecordSchema,
  createAppBuilderAppSchema,
  decideAppBuilderChangeSchema,
  executeAppBuilderActionSchema,
  importAppBuilderPackageSchema,
  publishAppBuilderSchema,
  saveAppBuilderDraftSchema,
  updateAppBuilderRecordSchema,
  validateAppBuilderDraftSchema,
};

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const appBuilderAppSchema = z
  .object({
    id: z.int(),
    key: appBuilderKeySchema,
    name: appBuilderLabelSchema,
    draft: appBuilderDefinitionSchema,
    revision: z.int(),
    activeVersion: z.int().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'AppBuilderApp' });
export type AppBuilderApp = z.infer<typeof appBuilderAppSchema>;

export const appBuilderMigrationPlanSchema = z
  .object({
    fingerprint: z.string(),
    steps: z.array(
      z.object({
        kind: z.enum(['remove-model', 'remove-field', 'change-field', 'backfill-field']),
        model: appBuilderKeySchema,
        field: appBuilderKeySchema.nullable(),
        affectedRows: z.int().nonnegative(),
        description: z.string(),
      }),
    ),
  })
  .meta({ id: 'AppBuilderMigrationPlan' });
export type AppBuilderMigrationPlan = z.infer<typeof appBuilderMigrationPlanSchema>;

export const appBuilderRecoveryPlanSchema = z
  .object({
    fingerprint: z.string(),
    steps: z.array(
      z.object({
        model: appBuilderLabelSchema,
        field: appBuilderLabelSchema.nullable(),
        destination: appBuilderKeySchema.nullable(),
        restoredRows: z.int().nonnegative(),
        preservedRows: z.int().nonnegative(),
      }),
    ),
  })
  .meta({ id: 'AppBuilderRecoveryPlan' });
export type AppBuilderRecoveryPlan = z.infer<typeof appBuilderRecoveryPlanSchema>;

export const appBuilderReleaseSchema = z
  .object({
    version: z.int(),
    revision: z.int(),
    definition: appBuilderDefinitionSchema,
    publishedBy: z.int().nullable(),
    publishedAt: z.string(),
    migration: appBuilderMigrationPlanSchema.optional(),
    recoverable: z.boolean(),
    restoredFrom: z.int().nullable(),
    delivery: appBuilderDeliverySchema.optional(),
    /** 本次发布是否改变了模型物理结构（配置发布为 config；结构发布为 structure）。 */
    kind: z.enum(['config', 'structure']),
  })
  .meta({ id: 'AppBuilderRelease' });
export type AppBuilderRelease = z.infer<typeof appBuilderReleaseSchema>;

export const appBuilderReleaseSummarySchema = z
  .object({
    version: z.int(),
    revision: z.int(),
    publishedBy: z.int().nullable(),
    publishedAt: z.string(),
    recoverable: z.boolean(),
    restoredFrom: z.int().nullable(),
    /** 本次发布是否改变了模型物理结构（配置发布为 config；结构发布为 structure）。 */
    kind: z.enum(['config', 'structure']),
    modelCount: z.int().nonnegative(),
    fieldCount: z.int().nonnegative(),
  })
  .meta({ id: 'AppBuilderReleaseSummary' });
export type AppBuilderReleaseSummary = z.infer<typeof appBuilderReleaseSummarySchema>;

export const appBuilderRuntimeSchema = z
  .object({
    appId: z.int(),
    appName: z.string(),
    version: z.int().nonnegative(),
    models: z.array(appBuilderModelSchema),
    forms: z.array(appBuilderFormSchema),
    pages: z.array(appBuilderPageSchema),
    navigation: z.array(appBuilderNavigationSchema),
    homePageKey: appBuilderKeySchema.nullable(),
  })
  .meta({ id: 'AppBuilderRuntime' });
export type AppBuilderRuntime = z.infer<typeof appBuilderRuntimeSchema>;

export const appBuilderRuntimeAppSchema = z
  .object({
    id: z.int(),
    key: appBuilderKeySchema,
    name: appBuilderLabelSchema,
    version: z.int().positive(),
  })
  .meta({ id: 'AppBuilderRuntimeApp' });
export type AppBuilderRuntimeApp = z.infer<typeof appBuilderRuntimeAppSchema>;

export const appBuilderRecordSchema = z
  .object({
    id: z.int(),
    revision: z.int(),
    values: appBuilderRecordValuesSchema,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: 'AppBuilderRecord' });
export type AppBuilderRecord = z.infer<typeof appBuilderRecordSchema>;

export const appBuilderPendingChangeSchema = z
  .object({
    id: z.int(),
    model: appBuilderKeySchema,
    recordId: z.int(),
    action: appBuilderKeySchema,
    actionLabel: z.string().optional(),
    mode: z.enum(APP_BUILDER_ACTION_MODES).optional(),
    status: z.enum(APP_BUILDER_CHANGE_STATUSES),
    revision: z.int(),
    requestedBy: z.int(),
    workflowInstanceId: z.int().nullable().optional(),
    createdAt: z.string(),
    inputs: appBuilderRecordValuesSchema.optional(),
    steps: z.array(appBuilderChangeStepSummarySchema).optional(),
  })
  .meta({ id: 'AppBuilderPendingChange' });
export type AppBuilderPendingChange = z.infer<typeof appBuilderPendingChangeSchema>;

export const appBuilderActionOutcomeSchema = z
  .object({
    record: appBuilderRecordSchema.nullable(),
    change: appBuilderPendingChangeSchema.nullable(),
  })
  .meta({ id: 'AppBuilderActionOutcome' });
export type AppBuilderActionOutcome = z.infer<typeof appBuilderActionOutcomeSchema>;

export const appBuilderChangeDecisionResultSchema = z
  .object({
    record: appBuilderRecordSchema.nullable(),
    change: appBuilderPendingChangeSchema,
  })
  .meta({ id: 'AppBuilderChangeDecisionResult' });
export type AppBuilderChangeDecisionResult = z.infer<typeof appBuilderChangeDecisionResultSchema>;

export const appBuilderAuditSchema = z
  .object({
    id: z.int(),
    model: z.string().nullable(),
    recordId: z.int().nullable(),
    event: z.string(),
    actorId: z.int().nullable(),
    createdAt: z.string(),
  })
  .meta({ id: 'AppBuilderAudit' });
export type AppBuilderAudit = z.infer<typeof appBuilderAuditSchema>;

export const appBuilderExportRecordsSchema = z
  .object({
    columns: z.array(appBuilderKeySchema),
    rows: z.array(appBuilderRecordSchema),
  })
  .meta({ id: 'AppBuilderExportRecords' });
export type AppBuilderExportRecords = z.infer<typeof appBuilderExportRecordsSchema>;

export const appBuilderDefinitionIssueSchema = z
  .object({
    path: z.string(),
    code: z.string(),
    message: z.string(),
  })
  .meta({ id: 'AppBuilderDefinitionIssue' });
export type AppBuilderDefinitionIssueSchema = z.infer<typeof appBuilderDefinitionIssueSchema>;

export const appBuilderValidationResultSchema = z
  .object({
    ok: z.boolean(),
    issues: z.array(appBuilderDefinitionIssueSchema),
    migration: appBuilderMigrationPlanSchema.optional(),
    releaseKind: z.enum(['config', 'structure']).optional(),
  })
  .meta({ id: 'AppBuilderValidationResult' });
export type AppBuilderValidationResult = z.infer<typeof appBuilderValidationResultSchema>;

export const appBuilderPackageUpgradePreviewSchema = z
  .object({
    expectedRevision: z.int().positive(),
    fingerprint: z.string(),
    targetVersion: z.int().positive(),
    delivery: appBuilderDeliverySchema,
    validation: appBuilderValidationResultSchema,
  })
  .meta({ id: 'AppBuilderPackageUpgradePreview' });
export type AppBuilderPackageUpgradePreview = z.infer<typeof appBuilderPackageUpgradePreviewSchema>;

// ─── 查询与路径参数 ──────────────────────────────────────────────────────────

const modelParam = idParam.extend({
  model: appBuilderKeySchema.meta({ description: '模型逻辑键', example: 'device' }),
});

const recordParam = modelParam.extend({
  recordId: z.coerce.number().int().positive().meta({ description: '业务记录 ID', example: 1 }),
});

const changeParam = idParam.extend({
  changeId: z.coerce.number().int().positive().meta({ description: '待审批变更 ID', example: 1 }),
});

const relatedListParam = idParam.extend({
  pageKey: appBuilderKeySchema.meta({ description: '普通详情页键', example: 'device_detail' }),
  relatedListKey: appBuilderKeySchema.meta({ description: '详情页关联列表键', example: 'tickets' }),
  parentRecordId: z.coerce.number().int().positive().meta({ description: '关联列表所在父记录 ID', example: 1 }),
});

const appListQuery = paginationQuery.extend({
  search: keywordQuery('应用键 / 名称', { max: APP_BUILDER_LIMITS.searchLength }),
});

const recordFilterQueryShape = {
  search: keywordQuery('记录字段', {
    max: APP_BUILDER_LIMITS.searchLength,
    description: '按模型可搜索字段模糊匹配',
  }),
  filters: z
    .string()
    .max(APP_BUILDER_LIMITS.filtersLength)
    .optional()
    .meta({ description: 'JSON 序列化的字段筛选对象，键为字段键' }),
  sortField: appBuilderKeySchema.optional().meta({ description: '排序字段键' }),
  sortDirection: queryEnum(APP_BUILDER_VIEW_SORT_DIRECTIONS, {
    description: '排序方向，默认随视图定义',
    options: [
      { value: 'asc', label: '升序' },
      { value: 'desc', label: '降序' },
    ],
  }),
};

const listRecordsQuery = paginationQuery.extend(recordFilterQueryShape);
const exportRecordsQuery = z.object(recordFilterQueryShape);

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const appBuilderContract = defineContract(
  '/api/app-builder',
  {
    list: op.get('/apps', {
      access: { permission: 'app-builder:design:manage' },
      query: appListQuery,
      response: paginated(appBuilderAppSchema),
      summary: '应用分页列表',
    }),
    create: op.post('/apps', {
      command: syncCommand('app-builder.apps.create'),
      access: { permission: 'app-builder:design:manage' },
      audit: '创建应用',
      body: createAppBuilderAppSchema,
      response: appBuilderAppSchema,
      summary: '创建应用',
    }),
    importPackage: op.post('/apps/import', {
      command: syncCommand('app-builder.apps.import-package'),
      access: { permission: 'app-builder:design:manage' },
      audit: '导入应用包',
      body: importAppBuilderPackageSchema,
      response: appBuilderAppSchema,
      summary: '导入应用包',
    }),
    get: op.get('/apps/{id}', {
      access: { permission: 'app-builder:design:manage' },
      params: idParam,
      response: appBuilderAppSchema,
      summary: '应用详情（含当前草稿）',
    }),
    saveDraft: op.put('/apps/{id}', {
      command: syncCommand('app-builder.apps.save-draft'),
      access: { permission: 'app-builder:design:manage' },
      audit: '保存应用草稿',
      params: idParam,
      body: saveAppBuilderDraftSchema,
      response: appBuilderAppSchema,
      summary: '保存应用草稿（乐观锁）',
    }),
    validate: op.post('/apps/{id}/validate', {
      command: naturalSyncCommand('app-builder.apps.validate', 'read-only-query'),
      access: { permission: 'app-builder:design:manage' },
      params: idParam,
      body: validateAppBuilderDraftSchema,
      response: appBuilderValidationResultSchema,
      summary: '静态编译校验应用定义',
    }),
    publish: op.post('/apps/{id}/publish', {
      command: naturalSyncCommand('app-builder.apps.publish', 'state-idempotent'),
      access: { permission: 'app-builder:design:manage' },
      audit: '发布应用',
      params: idParam,
      body: publishAppBuilderSchema,
      response: appBuilderAppSchema,
      summary: '发布应用版本（乐观锁）',
    }),
    releases: op.get('/apps/{id}/releases', {
      access: { permission: 'app-builder:design:manage' },
      params: idParam,
      response: z.array(appBuilderReleaseSummarySchema),
      summary: '应用发布版本列表',
    }),
    releaseDetail: op.get('/apps/{id}/releases/{version}', {
      access: { permission: 'app-builder:design:manage' },
      params: idParam.extend({ version: idParam.shape.id }),
      response: appBuilderReleaseSchema,
      summary: '应用发布版本详情',
    }),
    previewRecovery: op.get('/apps/{id}/releases/{version}/recovery', {
      access: { permission: 'app-builder:design:manage' },
      params: idParam.extend({ version: idParam.shape.id }),
      response: appBuilderRecoveryPlanSchema,
      summary: '预览迁移恢复点与保留记录',
    }),
    restoreRelease: op.post('/apps/{id}/releases/{version}/restore', {
      access: { permission: 'app-builder:design:manage' },
      command: naturalSyncCommand('app-builder.apps.restore-release', 'state-idempotent'),
      params: idParam.extend({ version: idParam.shape.id }),
      body: z.object({ expectedRevision: z.int().positive(), fingerprint: z.string().regex(/^[0-9a-f]{64}$/) }),
      response: appBuilderAppSchema,
      summary: '合并恢复历史数据并发布新版本',
    }),
    previewPackageUpgrade: op.post('/apps/{id}/package/preview', {
      access: { permission: 'app-builder:design:manage' },
      command: naturalSyncCommand('app-builder.apps.preview-package-upgrade', 'read-only-query'),
      params: idParam,
      body: appBuilderPackageBindingsSchema,
      response: appBuilderPackageUpgradePreviewSchema,
      summary: '校验目标环境绑定并预检应用包升级影响',
    }),
    stagePackageUpgrade: op.post('/apps/{id}/package/upgrade', {
      access: { permission: 'app-builder:design:manage' },
      command: syncCommand('app-builder.apps.stage-package-upgrade'),
      params: idParam,
      body: stageAppBuilderPackageSchema,
      response: appBuilderAppSchema,
      audit: { description: '准备应用包升级', recordBody: false, recordResponseBody: false },
      summary: '将已预检的应用包写入目标升级草稿',
    }),
    submitPublication: op.post('/apps/{id}/publication-tasks', {
      access: { permission: 'app-builder:design:manage' },
      command: syncCommand('app-builder.apps.submit-publication'),
      params: idParam,
      body: appBuilderPublicationInputSchema,
      response: asyncTaskSchema,
      audit: { description: '提交应用发布任务', recordBody: false, recordResponseBody: false },
      summary: '提交应用发布或恢复任务',
    }),
    publicationTasks: op.get('/apps/{id}/publication-tasks', {
      access: { permission: 'app-builder:design:manage' },
      params: idParam,
      query: paginationQuery,
      response: paginated(asyncTaskSchema),
      summary: '按应用查询发布和恢复任务',
    }),
    activateRelease: op.post('/apps/{id}/releases/{version}/activate', {
      command: syncCommand('app-builder.apps.activate-release'),
      access: { permission: 'app-builder:design:manage' },
      audit: '激活应用版本',
      params: idParam.extend({ version: z.coerce.number().int().positive() }),
      body: publishAppBuilderSchema,
      response: appBuilderAppSchema,
      summary: '重新激活已发布的兼容版本',
    }),
    exportPackage: op.get('/apps/{id}/package', {
      access: { permission: 'app-builder:design:manage' },
      params: idParam,
      response: appBuilderPackageSchema,
      summary: '导出当前发布版本的应用包',
    }),
    roleOptions: op.get('/role-options', {
      access: { permission: 'app-builder:design:manage' },
      response: z.array(
        z
          .object({
            code: appBuilderKeySchema,
            name: appBuilderLabelSchema,
          })
          .meta({ id: 'AppBuilderRoleOption' }),
      ),
      summary: '当前租户可映射的应用角色目录（不含平台角色）',
    }),
    workflowOptions: op.get('/workflow-options', {
      access: { permission: 'app-builder:design:manage' },
      response: z.array(z.object({ id: z.int(), name: z.string() })),
      summary: '应用动作可绑定的已发布业务工作流',
    }),
    runtimeApps: op.get('/runtime-apps', {
      access: { permission: 'app-builder:runtime:access' },
      response: z.array(appBuilderRuntimeAppSchema),
      summary: '获取当前用户可运行的已发布应用目录',
    }),
    runtime: op.get('/apps/{id}/runtime', {
      access: { permission: 'app-builder:runtime:access' },
      params: idParam,
      response: appBuilderRuntimeSchema,
      summary: '获取当前用户可用的应用运行时定义',
    }),
    previewRuntime: op.get('/apps/{id}/preview', {
      access: { permission: 'app-builder:design:manage' },
      params: idParam,
      query: z.object({
        role: appBuilderKeySchema
          .optional()
          .meta({ description: '仅用于预览测试视图的角色模拟，不切换账号、不授予写权限' }),
      }),
      response: appBuilderRuntimeSchema,
      summary: '获取当前草稿的预览运行时配置（不写入业务数据）',
    }),
    workbench: op.get('/apps/{id}/workbench', {
      access: { permission: 'app-builder:runtime:access' },
      params: idParam,
      query: z.object({
        pageKey: appBuilderKeySchema.optional().meta({ description: '工作台页面键；省略时取当前首页或首个工作台页面' }),
      }),
      response: appBuilderWorkbenchDataSchema,
      summary: '读取当前生效发布定义的工作台统计与待办（按当前角色与字段权限裁剪）',
    }),
    listRecords: op.get('/apps/{id}/models/{model}/records', {
      access: { permission: 'app-builder:runtime:access' },
      params: modelParam,
      query: listRecordsQuery,
      response: paginated(appBuilderRecordSchema),
      summary: '业务记录分页列表',
    }),
    exportRecords: op.get('/apps/{id}/models/{model}/records/export', {
      access: { permission: 'app-builder:runtime:access' },
      params: modelParam,
      query: exportRecordsQuery,
      response: appBuilderExportRecordsSchema,
      summary: '导出业务记录投影',
    }),
    listRelatedRecords: op.get(
      '/apps/{id}/pages/{pageKey}/related-lists/{relatedListKey}/parents/{parentRecordId}/records',
      {
        access: { permission: 'app-builder:runtime:access' },
        params: relatedListParam,
        query: listRecordsQuery,
        response: paginated(appBuilderRecordSchema),
        summary: '按详情页关联列表查询父记录关联的子记录',
      },
    ),
    createRecord: op.post('/apps/{id}/models/{model}/records', {
      command: syncCommand('app-builder.records.create'),
      access: { permission: 'app-builder:runtime:access' },
      audit: { description: '创建业务记录', recordBody: false, recordResponseBody: false },
      params: modelParam,
      body: createAppBuilderRecordSchema,
      response: appBuilderRecordSchema,
      summary: '创建业务记录',
    }),
    getRecord: op.get('/apps/{id}/models/{model}/records/{recordId}', {
      access: { permission: 'app-builder:runtime:access' },
      params: recordParam,
      response: appBuilderRecordSchema,
      summary: '业务记录详情',
    }),
    updateRecord: op.put('/apps/{id}/models/{model}/records/{recordId}', {
      command: syncCommand('app-builder.records.update'),
      access: { permission: 'app-builder:runtime:access' },
      audit: { description: '更新业务记录', recordBody: false, recordResponseBody: false },
      params: recordParam,
      body: updateAppBuilderRecordSchema,
      response: appBuilderRecordSchema,
      summary: '更新业务记录（乐观锁）',
    }),
    submitForm: op.post('/apps/{id}/forms/{formKey}/submit', {
      command: syncCommand('app-builder.forms.submit'),
      access: { permission: 'app-builder:runtime:access' },
      audit: { description: '按配置表单提交业务数据', recordBody: false, recordResponseBody: false },
      params: idParam.extend({
        formKey: appBuilderKeySchema.meta({ description: '已发布定义中的表单键' }),
      }),
      body: appBuilderFormSubmitSchema,
      response: appBuilderActionOutcomeSchema,
      summary: '按已发布定义的表单提交新增、编辑或业务动作',
    }),
    executeAction: op.post('/apps/{id}/models/{model}/records/{recordId}/actions', {
      command: syncCommand('app-builder.records.execute-action'),
      access: { permission: 'app-builder:runtime:access' },
      audit: { description: '执行业务记录动作', recordBody: false, recordResponseBody: false },
      params: recordParam,
      body: executeAppBuilderActionSchema,
      response: appBuilderActionOutcomeSchema,
      summary: '执行业务记录动作（可产生待审批提案）',
    }),
    workflowChange: op.get('/workflow-changes/{changeId}/instances/{instanceId}', {
      access: { permission: 'app-builder:runtime:access' },
      params: z.object({
        changeId: idParam.shape.id,
        instanceId: idParam.shape.id,
      }),
      response: appBuilderPendingChangeSchema,
      summary: '读取具体工作流实例关联的冻结变更提案',
    }),
    listChanges: op.get('/apps/{id}/changes', {
      access: { permission: 'app-builder:runtime:access' },
      params: idParam,
      query: paginationQuery,
      response: paginated(appBuilderPendingChangeSchema),
      summary: '待审批变更分页列表',
    }),
    decideChange: op.post('/apps/{id}/changes/{changeId}/decide', {
      command: syncCommand('app-builder.changes.decide'),
      access: { permission: 'app-builder:runtime:access' },
      audit: { description: '审批业务变更', recordBody: false, recordResponseBody: false },
      params: changeParam,
      body: decideAppBuilderChangeSchema,
      response: appBuilderChangeDecisionResultSchema,
      summary: '通过或驳回待审批变更（乐观锁）',
    }),
    audit: op.get('/apps/{id}/audit', {
      access: { permission: 'app-builder:audit:read' },
      params: idParam,
      query: paginationQuery,
      response: paginated(appBuilderAuditSchema),
      summary: '业务记录审计分页列表',
    }),
  },
  {
    auditModule: '应用搭建',
    feature: 'app-builder',
    tags: ['应用搭建'],
  },
);

export type AppBuilderContract = typeof appBuilderContract;
