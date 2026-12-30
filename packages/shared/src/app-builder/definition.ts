import * as z from 'zod';
import {
  APP_BUILDER_ACTION_KINDS,
  APP_BUILDER_FIELD_TYPES,
  APP_BUILDER_KEY_MAX_LENGTH,
  APP_BUILDER_KEY_PATTERN,
  APP_BUILDER_LABEL_MAX_LENGTH,
  APP_BUILDER_LIMITS,
  APP_BUILDER_POLICY_OPERATIONS,
  APP_BUILDER_POLICY_SCOPES,
  APP_BUILDER_VIEW_SORT_DIRECTIONS,
} from './constants';

export const appBuilderKeySchema = z
  .string()
  .min(1)
  .max(APP_BUILDER_KEY_MAX_LENGTH)
  .regex(APP_BUILDER_KEY_PATTERN, `键必须为小写字母开头的 ${APP_BUILDER_KEY_MAX_LENGTH} 位以内小写字母、数字或下划线`);

export const appBuilderLabelSchema = z.string().trim().min(1).max(APP_BUILDER_LABEL_MAX_LENGTH);

const appBuilderOptionSchema = z.string().trim().min(1).max(APP_BUILDER_LIMITS.optionLength);

export const appBuilderFieldSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    type: z.enum(APP_BUILDER_FIELD_TYPES),
    required: z.boolean().optional(),
    unique: z.boolean().optional(),
    indexed: z.boolean().optional(),
    options: z.array(appBuilderOptionSchema).max(APP_BUILDER_LIMITS.enumOptions).optional(),
    targetModel: appBuilderKeySchema.optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderField' });

export type AppBuilderField = z.infer<typeof appBuilderFieldSchema>;

export const appBuilderViewSortSchema = z
  .object({
    field: appBuilderKeySchema,
    direction: z.enum(APP_BUILDER_VIEW_SORT_DIRECTIONS),
  })
  .strict()
  .meta({ id: 'AppBuilderViewSort' });

export type AppBuilderViewSort = z.infer<typeof appBuilderViewSortSchema>;

export const appBuilderViewSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    columns: z.array(appBuilderKeySchema).max(APP_BUILDER_LIMITS.viewColumns),
    filters: z.array(appBuilderKeySchema).max(APP_BUILDER_LIMITS.viewFilters),
    sort: appBuilderViewSortSchema.optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderView' });

export type AppBuilderView = z.infer<typeof appBuilderViewSchema>;

export const appBuilderPolicySchema = z
  .object({
    role: appBuilderKeySchema,
    scope: z.enum(APP_BUILDER_POLICY_SCOPES),
    operations: z.array(z.enum(APP_BUILDER_POLICY_OPERATIONS)).max(APP_BUILDER_LIMITS.policyOperations),
    readFields: z.array(appBuilderKeySchema).max(APP_BUILDER_LIMITS.policyFields),
    writeFields: z.array(appBuilderKeySchema).max(APP_BUILDER_LIMITS.policyFields),
  })
  .strict()
  .meta({ id: 'AppBuilderPolicy' });

export type AppBuilderPolicy = z.infer<typeof appBuilderPolicySchema>;

export const appBuilderActionSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    kind: z.enum(APP_BUILDER_ACTION_KINDS),
    fields: z.array(appBuilderKeySchema).max(APP_BUILDER_LIMITS.actionFields),
    approval: z.boolean(),
    workflowDefinitionId: z.int().positive().optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderAction' });

export type AppBuilderAction = z.infer<typeof appBuilderActionSchema>;

export const appBuilderModelSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    fields: z.array(appBuilderFieldSchema).max(APP_BUILDER_LIMITS.fieldsPerModel),
    views: z.array(appBuilderViewSchema).max(APP_BUILDER_LIMITS.viewsPerModel),
    policies: z.array(appBuilderPolicySchema).max(APP_BUILDER_LIMITS.policiesPerModel),
    actions: z.array(appBuilderActionSchema).max(APP_BUILDER_LIMITS.actionsPerModel),
  })
  .strict()
  .meta({ id: 'AppBuilderModel' });

export type AppBuilderModel = z.infer<typeof appBuilderModelSchema>;

export const appBuilderDefinitionSchema = z
  .object({
    schemaVersion: z.literal(1),
    models: z.array(appBuilderModelSchema).max(APP_BUILDER_LIMITS.models),
  })
  .strict()
  .meta({ id: 'AppBuilderDefinition' });

export type AppBuilderDefinition = z.infer<typeof appBuilderDefinitionSchema>;

export interface AppBuilderDefinitionIssue {
  /** 定义文档内的稳定路径，如 `models[0].fields[1].targetModel` */
  readonly path: string;
  /** 机器可判定的稳定问题码 */
  readonly code: string;
  /** 面向设计者的问题说明 */
  readonly message: string;
}

export type AppBuilderDefinitionCompileResult =
  | {
      readonly ok: true;
      readonly definition: AppBuilderDefinition;
      readonly issues: readonly [];
    }
  | {
      readonly ok: false;
      readonly definition: null;
      readonly issues: readonly AppBuilderDefinitionIssue[];
    };

function issuePath(path: readonly PropertyKey[]): string {
  let result = '';
  for (const segment of path) {
    if (typeof segment === 'number') result += `[${segment}]`;
    else if (result === '') result = String(segment);
    else result += `.${String(segment)}`;
  }
  return result || '$';
}

function pushDuplicateIssues(
  values: readonly string[],
  basePath: string,
  code: string,
  label: string,
  issues: AppBuilderDefinitionIssue[],
  seen = new Set<string>(),
) {
  const reported = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) {
      if (!reported.has(value)) {
        issues.push({ path: basePath, code, message: `${label}「${value}」重复` });
        reported.add(value);
      }
    } else {
      seen.add(value);
    }
  }
}

function collectDefinitionIssues(definition: AppBuilderDefinition): AppBuilderDefinitionIssue[] {
  const issues: AppBuilderDefinitionIssue[] = [];
  if (definition.models.length === 0) {
    issues.push({ path: 'models', code: 'empty_models', message: '至少需要定义一个业务模型' });
    return issues;
  }

  const modelKeys = new Set<string>();
  for (const [modelIndex, model] of definition.models.entries()) {
    if (modelKeys.has(model.key)) {
      issues.push({
        path: `models[${modelIndex}].key`,
        code: 'duplicate_model_key',
        message: `模型键「${model.key}」重复`,
      });
    }
    modelKeys.add(model.key);
  }

  for (const [modelIndex, model] of definition.models.entries()) {
    const modelPath = `models[${modelIndex}]`;
    if (model.fields.length === 0) {
      issues.push({ path: `${modelPath}.fields`, code: 'empty_model_fields', message: '模型至少需要一个字段' });
    }

    const fieldKeys = new Set<string>();
    for (const [fieldIndex, field] of model.fields.entries()) {
      const fieldPath = `${modelPath}.fields[${fieldIndex}]`;
      if (fieldKeys.has(field.key)) {
        issues.push({
          path: `${fieldPath}.key`,
          code: 'duplicate_field_key',
          message: `字段键「${field.key}」重复`,
        });
      }
      fieldKeys.add(field.key);

      if (field.type === 'enum') {
        if (!field.options?.length) {
          issues.push({
            path: `${fieldPath}.options`,
            code: 'enum_options_required',
            message: '枚举字段至少需要一个选项',
          });
        } else {
          pushDuplicateIssues(field.options, `${fieldPath}.options`, 'duplicate_enum_option', '枚举选项', issues);
        }
        if (field.targetModel) {
          issues.push({
            path: `${fieldPath}.targetModel`,
            code: 'relation_target_not_allowed',
            message: '只有关联字段可以声明 targetModel',
          });
        }
      } else if (field.type === 'relation') {
        if (!field.targetModel) {
          issues.push({
            path: `${fieldPath}.targetModel`,
            code: 'relation_target_required',
            message: '关联字段必须声明 targetModel',
          });
        } else if (!modelKeys.has(field.targetModel)) {
          issues.push({
            path: `${fieldPath}.targetModel`,
            code: 'unknown_relation_target',
            message: `关联目标模型「${field.targetModel}」不存在`,
          });
        }
        if (field.options) {
          issues.push({
            path: `${fieldPath}.options`,
            code: 'enum_options_not_allowed',
            message: '只有枚举字段可以声明 options',
          });
        }
      } else {
        if (field.options) {
          issues.push({
            path: `${fieldPath}.options`,
            code: 'enum_options_not_allowed',
            message: '只有枚举字段可以声明 options',
          });
        }
        if (field.targetModel) {
          issues.push({
            path: `${fieldPath}.targetModel`,
            code: 'relation_target_not_allowed',
            message: '只有关联字段可以声明 targetModel',
          });
        }
      }
    }

    const viewKeys = new Set<string>();
    for (const [viewIndex, view] of model.views.entries()) {
      const viewPath = `${modelPath}.views[${viewIndex}]`;
      if (viewKeys.has(view.key)) {
        issues.push({
          path: `${viewPath}.key`,
          code: 'duplicate_view_key',
          message: `视图键「${view.key}」重复`,
        });
      }
      viewKeys.add(view.key);
      if (view.columns.length === 0) {
        issues.push({ path: `${viewPath}.columns`, code: 'view_columns_required', message: '视图至少需要一列' });
      }
      pushDuplicateIssues(view.columns, `${viewPath}.columns`, 'duplicate_view_column', '视图列', issues);
      for (const [columnIndex, column] of view.columns.entries()) {
        if (!fieldKeys.has(column)) {
          issues.push({
            path: `${viewPath}.columns[${columnIndex}]`,
            code: 'unknown_view_column',
            message: `视图列「${column}」不存在于当前模型字段中`,
          });
        }
      }
      pushDuplicateIssues(view.filters, `${viewPath}.filters`, 'duplicate_view_filter', '视图筛选', issues);
      for (const [filterIndex, filter] of view.filters.entries()) {
        if (!fieldKeys.has(filter)) {
          issues.push({
            path: `${viewPath}.filters[${filterIndex}]`,
            code: 'unknown_view_filter',
            message: `视图筛选字段「${filter}」不存在于当前模型字段中`,
          });
        }
      }
      if (view.sort && !fieldKeys.has(view.sort.field)) {
        issues.push({
          path: `${viewPath}.sort.field`,
          code: 'unknown_sort_field',
          message: `排序字段「${view.sort.field}」不存在于当前模型字段中`,
        });
      }
    }

    const policyRoles = new Set<string>();
    for (const [policyIndex, policy] of model.policies.entries()) {
      const policyPath = `${modelPath}.policies[${policyIndex}]`;
      if (policyRoles.has(policy.role)) {
        issues.push({
          path: `${policyPath}.role`,
          code: 'duplicate_policy_role',
          message: `同一模型只能为角色「${policy.role}」定义一条策略`,
        });
      }
      policyRoles.add(policy.role);
      if (policy.operations.length === 0) {
        issues.push({
          path: `${policyPath}.operations`,
          code: 'policy_operations_required',
          message: '策略至少需要声明一个操作',
        });
      }
      pushDuplicateIssues(
        policy.operations,
        `${policyPath}.operations`,
        'duplicate_policy_operation',
        '策略操作',
        issues,
      );
      pushDuplicateIssues(policy.readFields, `${policyPath}.readFields`, 'duplicate_read_field', '可读字段', issues);
      for (const [fieldIndex, field] of policy.readFields.entries()) {
        if (!fieldKeys.has(field)) {
          issues.push({
            path: `${policyPath}.readFields[${fieldIndex}]`,
            code: 'unknown_read_field',
            message: `可读字段「${field}」不存在于当前模型字段中`,
          });
        }
      }
      pushDuplicateIssues(policy.writeFields, `${policyPath}.writeFields`, 'duplicate_write_field', '可写字段', issues);
      for (const [fieldIndex, field] of policy.writeFields.entries()) {
        if (!fieldKeys.has(field)) {
          issues.push({
            path: `${policyPath}.writeFields[${fieldIndex}]`,
            code: 'unknown_write_field',
            message: `可写字段「${field}」不存在于当前模型字段中`,
          });
        }
      }
    }

    const actionKeys = new Set<string>();
    for (const [actionIndex, action] of model.actions.entries()) {
      const actionPath = `${modelPath}.actions[${actionIndex}]`;
      if (actionKeys.has(action.key)) {
        issues.push({
          path: `${actionPath}.key`,
          code: 'duplicate_action_key',
          message: `动作键「${action.key}」重复`,
        });
      }
      actionKeys.add(action.key);
      if (action.workflowDefinitionId !== undefined && !action.approval) {
        issues.push({
          path: `${actionPath}.workflowDefinitionId`,
          code: 'workflow_requires_approval',
          message: '绑定工作流的动作必须启用审批',
        });
      }
      if (action.kind === 'update' && action.fields.length === 0) {
        issues.push({
          path: `${actionPath}.fields`,
          code: 'update_action_fields_required',
          message: '更新动作至少需要声明一个可更新字段',
        });
      }
      pushDuplicateIssues(action.fields, `${actionPath}.fields`, 'duplicate_action_field', '动作字段', issues);
      for (const [fieldIndex, field] of action.fields.entries()) {
        if (!fieldKeys.has(field)) {
          issues.push({
            path: `${actionPath}.fields[${fieldIndex}]`,
            code: 'unknown_action_field',
            message: `动作字段「${field}」不存在于当前模型字段中`,
          });
        }
      }
    }
  }

  return issues;
}

/**
 * 静态编译并校验定义。结构错误与跨引用错误按文档遍历顺序稳定输出，不自动改写输入。
 * 保存草稿只要求结构合法；发布、运行时和导入应使用本函数确认 `ok`。
 */
export function compileAppBuilderDefinition(input: unknown): AppBuilderDefinitionCompileResult {
  const parsed = appBuilderDefinitionSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      definition: null,
      issues: parsed.error.issues.map((issue) => ({
        path: issuePath(issue.path),
        code: issue.code,
        message: issue.message,
      })),
    };
  }
  const issues = collectDefinitionIssues(parsed.data);
  if (issues.length > 0) return { ok: false, definition: null, issues };
  return { ok: true, definition: parsed.data, issues: [] };
}
