import * as z from 'zod';
import { APP_BUILDER_CHANGE_DECISIONS, APP_BUILDER_PACKAGE_FORMAT, APP_BUILDER_PACKAGE_VERSION } from './constants';
import {
  appBuilderDefinitionSchema,
  appBuilderDynamicValueSchema,
  appBuilderKeySchema,
  appBuilderLabelSchema,
} from './definition';

export const appBuilderRecordValuesSchema = z.record(appBuilderKeySchema, appBuilderDynamicValueSchema);
export type AppBuilderRecordValues = z.infer<typeof appBuilderRecordValuesSchema>;

export const createAppBuilderAppSchema = z
  .object({
    key: appBuilderKeySchema,
    name: appBuilderLabelSchema,
    draft: appBuilderDefinitionSchema.optional(),
  })
  .strict()
  .meta({ id: 'CreateAppBuilderApp' });
export type CreateAppBuilderAppInput = z.infer<typeof createAppBuilderAppSchema>;

export const saveAppBuilderDraftSchema = z
  .object({
    expectedRevision: z.int().positive().meta({ description: '应用当前修订号，用于乐观锁校验' }),
    draft: appBuilderDefinitionSchema,
  })
  .strict()
  .meta({ id: 'SaveAppBuilderDraft' });
export type SaveAppBuilderDraftInput = z.infer<typeof saveAppBuilderDraftSchema>;

const appBuilderBackfillSchema = z
  .object({
    model: appBuilderKeySchema,
    field: appBuilderKeySchema,
    value: appBuilderDynamicValueSchema,
    replace: z.boolean().optional(),
  })
  .strict();
export type AppBuilderBackfill = z.infer<typeof appBuilderBackfillSchema>;
const migrationBackfills = z.array(appBuilderBackfillSchema).max(500).optional();

export const publishAppBuilderSchema = z
  .object({
    expectedRevision: z.int().positive().meta({ description: '应用当前修订号，用于乐观锁校验' }),
    migrationBackfills,
    migrationFingerprint: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
  })
  .strict()
  .meta({ id: 'PublishAppBuilderApp' });
export type PublishAppBuilderInput = z.infer<typeof publishAppBuilderSchema>;

export const appBuilderPublicationInputSchema = z.discriminatedUnion('kind', [
  publishAppBuilderSchema.extend({ kind: z.literal('publish') }),
  z
    .object({
      kind: z.literal('restore'),
      version: z.int().positive(),
      expectedRevision: z.int().positive(),
      fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .strict(),
]);
export type AppBuilderPublicationInput = z.infer<typeof appBuilderPublicationInputSchema>;

export const validateAppBuilderDraftSchema = z
  .object({
    definition: z.unknown().optional().meta({ description: '待校验定义；省略时校验服务端保存的当前草稿' }),
    migrationBackfills,
  })
  .strict()
  .meta({ id: 'ValidateAppBuilderDraft' });
export type ValidateAppBuilderDraftInput = z.infer<typeof validateAppBuilderDraftSchema>;

const packageHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const appBuilderDeliverySchema = z
  .object({
    sourceKey: appBuilderKeySchema,
    sourceVersion: z.int().positive(),
    checksum: packageHashSchema,
  })
  .strict()
  .meta({ id: 'AppBuilderDelivery' });
export type AppBuilderDelivery = z.infer<typeof appBuilderDeliverySchema>;

export const appBuilderPackageSchema = z
  .object({
    format: z.literal(APP_BUILDER_PACKAGE_FORMAT),
    version: z.literal(APP_BUILDER_PACKAGE_VERSION),
    key: appBuilderKeySchema,
    name: appBuilderLabelSchema,
    definition: appBuilderDefinitionSchema,
    release: z.object({ version: z.int().positive(), checksum: packageHashSchema }).strict(),
  })
  .strict()
  .meta({ id: 'AppBuilderPackage' });
export type AppBuilderPackage = z.infer<typeof appBuilderPackageSchema>;

export const appBuilderPackageBindingsSchema = z
  .object({
    package: appBuilderPackageSchema,
    /** 应用包声明的源角色键 → 目标租户角色目录中的角色键 */
    roleBindings: z.record(appBuilderKeySchema, appBuilderKeySchema).optional(),
    /** 源工作流定义 ID → 目标租户已发布的业务系统主导流程 ID */
    workflowBindings: z.record(z.string().regex(/^[1-9]\d*$/), z.int().positive()).optional(),
  })
  .strict();
export type AppBuilderPackageBindings = z.infer<typeof appBuilderPackageBindingsSchema>;
export const importAppBuilderPackageSchema = appBuilderPackageBindingsSchema
  .extend({
    key: appBuilderKeySchema,
    name: appBuilderLabelSchema,
  })
  .strict()
  .meta({ id: 'ImportAppBuilderPackage' });
export type ImportAppBuilderPackageInput = z.infer<typeof importAppBuilderPackageSchema>;

export const stageAppBuilderPackageSchema = appBuilderPackageBindingsSchema.extend({
  expectedRevision: z.int().positive(),
  fingerprint: packageHashSchema,
});
export type StageAppBuilderPackageInput = z.infer<typeof stageAppBuilderPackageSchema>;

export const createAppBuilderRecordSchema = z
  .object({
    values: appBuilderRecordValuesSchema,
  })
  .strict()
  .meta({ id: 'CreateAppBuilderRecord' });
export type CreateAppBuilderRecordInput = z.infer<typeof createAppBuilderRecordSchema>;

export const updateAppBuilderRecordSchema = z
  .object({
    expectedRevision: z.int().positive().meta({ description: '记录当前修订号，用于乐观锁校验' }),
    values: appBuilderRecordValuesSchema,
  })
  .strict()
  .meta({ id: 'UpdateAppBuilderRecord' });
export type UpdateAppBuilderRecordInput = z.infer<typeof updateAppBuilderRecordSchema>;

export const executeAppBuilderActionSchema = z
  .object({
    action: appBuilderKeySchema.meta({ description: '模型动作键' }),
    expectedRevision: z.int().positive().meta({ description: '主记录当前修订号，用于乐观锁校验' }),
    inputs: appBuilderRecordValuesSchema.meta({ description: '业务动作声明的强类型输入值' }),
  })
  .strict()
  .meta({ id: 'ExecuteAppBuilderAction' });
export type ExecuteAppBuilderActionInput = z.infer<typeof executeAppBuilderActionSchema>;

/** 表单上下文：关联列表新增绑定父记录，或表单页按声明参数绑定目标字段。 */
export const appBuilderFormContextSchema = z
  .discriminatedUnion('kind', [
    z
      .object({
        kind: z.literal('related_parent'),
        relatedListKey: appBuilderKeySchema.meta({ description: '来源普通详情页的关联列表键' }),
        parentRecordId: z.int().positive().meta({ description: '关联列表所在父记录 ID' }),
      })
      .strict(),
    z
      .object({
        kind: z.literal('page_params'),
        params: z.record(appBuilderKeySchema, appBuilderDynamicValueSchema),
      })
      .strict(),
  ])
  .meta({ id: 'AppBuilderFormContext' });
export type AppBuilderFormContext = z.infer<typeof appBuilderFormContextSchema>;

export const appBuilderFormSubmitSchema = z
  .object({
    pageKey: appBuilderKeySchema.meta({ description: '提交来源页面键，必须引用当前表单' }),
    recordId: z.int().positive().optional().meta({ description: '编辑或业务动作表单的目标记录 ID' }),
    expectedRevision: z.int().positive().optional().meta({ description: '目标记录修订号，用于乐观锁校验' }),
    context: appBuilderFormContextSchema.optional().meta({
      description: '关联列表或页面参数绑定上下文；由已发布定义解析并校验，不作为越权依据',
    }),
    values: appBuilderRecordValuesSchema,
  })
  .strict()
  .meta({ id: 'AppBuilderFormSubmit' });
export type AppBuilderFormSubmitInput = z.infer<typeof appBuilderFormSubmitSchema>;

export const decideAppBuilderChangeSchema = z
  .object({
    decision: z.enum(APP_BUILDER_CHANGE_DECISIONS),
    expectedRevision: z.int().positive().meta({ description: '待审变更当前修订号，用于乐观锁校验' }),
  })
  .strict()
  .meta({ id: 'DecideAppBuilderChange' });
export type DecideAppBuilderChangeInput = z.infer<typeof decideAppBuilderChangeSchema>;
