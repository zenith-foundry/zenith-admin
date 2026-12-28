import * as z from 'zod';
import { findInvalidWorkflowFormulas } from './formula';
import { workflowFlowDataSchema } from './graph-schema';
import { workflowCustomFormConfigSchema, workflowFormSchemaSchema, workflowFormTypeSchema } from './validation';

// ── 流程定义导入（自包含 JSON）──
export const importWorkflowDefinitionSchema = z
  .object({
    name: z.string().min(1, '流程名称不能为空').max(128),
    description: z.string().max(512).nullable().optional(),
    categoryName: z.string().max(64).nullable().optional(),
    flowData: workflowFlowDataSchema.nullable(),
    formType: workflowFormTypeSchema.optional(),
    customForm: workflowCustomFormConfigSchema.nullable().optional(),
    form: z
      .object({
        name: z.string().max(128),
        description: z.string().max(512).nullable().optional(),
        schema: z.unknown(),
      })
      .nullable()
      .optional(),
    schemaVersion: z.number().int().positive().optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.formType ?? 'designer') !== 'designer' || !value.form) return;
    const parsed = workflowFormSchemaSchema.safeParse(value.form.schema ?? null);
    if (!parsed.success) {
      ctx.addIssue({
        code: 'custom',
        path: ['form', 'schema'],
        message: `导入的表单结构无效：${parsed.error.issues[0]?.message ?? '格式错误'}`,
      });
      return;
    }
    const [issue] = findInvalidWorkflowFormulas(parsed.data.fields);
    if (issue) {
      ctx.addIssue({
        code: 'custom',
        path: ['form', 'schema'],
        message: `字段「${issue.fieldLabel}」的公式格式无效`,
      });
    }
  });

export type ImportWorkflowDefinitionInput = z.infer<typeof importWorkflowDefinitionSchema>;
