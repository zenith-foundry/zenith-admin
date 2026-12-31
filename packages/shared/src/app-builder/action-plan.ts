import * as z from 'zod';
import { APP_BUILDER_ACTION_MODES, APP_BUILDER_LIMITS } from './constants';
import {
  appBuilderDynamicValueSchema,
  appBuilderKeySchema,
  appBuilderLabelSchema,
  type AppBuilderDynamicValue,
} from './definition';

/** 步骤中可冻结的值：已解析的标量，或对先前创建步骤记录的稳定引用。 */
export const appBuilderFrozenValueSchema = z
  .union([
    appBuilderDynamicValueSchema,
    z.object({ kind: z.literal('step_record'), step: appBuilderKeySchema }).strict(),
  ])
  .meta({ id: 'AppBuilderFrozenValue' });

export type AppBuilderFrozenValue = z.infer<typeof appBuilderFrozenValueSchema>;

export const appBuilderFrozenStepSchema = z
  .discriminatedUnion('kind', [
    z
      .object({
        key: appBuilderKeySchema,
        kind: z.literal('create'),
        model: appBuilderKeySchema,
        values: z.record(appBuilderKeySchema, appBuilderFrozenValueSchema),
      })
      .strict(),
    z
      .object({
        key: appBuilderKeySchema,
        kind: z.literal('update'),
        model: appBuilderKeySchema,
        recordId: z.int().positive(),
        expectedRevision: z.int().positive(),
        values: z.record(appBuilderKeySchema, appBuilderFrozenValueSchema),
      })
      .strict(),
    z
      .object({
        key: appBuilderKeySchema,
        kind: z.literal('archive'),
        model: appBuilderKeySchema,
        recordId: z.int().positive(),
        expectedRevision: z.int().positive(),
      })
      .strict(),
    z
      .object({
        key: appBuilderKeySchema,
        kind: z.literal('relate'),
        model: appBuilderKeySchema,
        recordId: z.int().positive(),
        expectedRevision: z.int().positive(),
        field: appBuilderKeySchema,
        targetModel: appBuilderKeySchema,
        target: z
          .union([
            z.object({ kind: z.literal('record'), recordId: z.int().positive() }).strict(),
            z.object({ kind: z.literal('step_record'), step: appBuilderKeySchema }).strict(),
          ])
          .meta({ id: 'AppBuilderFrozenRelateTarget' }),
      })
      .strict(),
  ])
  .meta({ id: 'AppBuilderFrozenStep' });

export type AppBuilderFrozenStep = z.infer<typeof appBuilderFrozenStepSchema>;

/** 审批提案冻结的已验证执行计划：输入、动作、发布版本绑定在变更行，主记录与目标修订号在此固定。 */
export const appBuilderFrozenPlanSchema = z
  .object({
    version: z.literal(1),
    action: z
      .object({
        key: appBuilderKeySchema,
        label: appBuilderLabelSchema,
        mode: z.enum(APP_BUILDER_ACTION_MODES),
      })
      .strict(),
    main: z
      .object({
        model: appBuilderKeySchema,
        recordId: z.int().positive(),
        revision: z.int().positive(),
      })
      .strict(),
    inputs: z.record(appBuilderKeySchema, appBuilderDynamicValueSchema),
    steps: z.array(appBuilderFrozenStepSchema).max(APP_BUILDER_LIMITS.actionSteps),
  })
  .meta({ id: 'AppBuilderFrozenPlan' });

export type AppBuilderFrozenPlan = z.infer<typeof appBuilderFrozenPlanSchema>;

export const appBuilderChangeStepSummarySchema = z
  .object({
    key: appBuilderKeySchema,
    kind: z.enum(['create', 'update', 'archive', 'relate']),
    model: appBuilderKeySchema,
    recordId: z.int().positive().nullable(),
    field: appBuilderKeySchema.nullable(),
  })
  .meta({ id: 'AppBuilderChangeStepSummary' });

export type AppBuilderChangeStepSummary = z.infer<typeof appBuilderChangeStepSummarySchema>;

export function summarizeFrozenPlan(plan: AppBuilderFrozenPlan): AppBuilderChangeStepSummary[] {
  return plan.steps.map((step) => ({
    key: step.key,
    kind: step.kind,
    model: step.model,
    recordId: step.kind === 'create' ? null : step.recordId,
    field: step.kind === 'relate' ? step.field : null,
  }));
}

export type AppBuilderActionInputValues = Record<string, AppBuilderDynamicValue>;
