import * as z from 'zod';
import {
  APP_BUILDER_ACTION_CONDITION_OPERATORS,
  APP_BUILDER_ACTION_CONDITION_SOURCES,
  APP_BUILDER_ACTION_INPUT_TYPES,
  APP_BUILDER_ACTION_MODES,
  APP_BUILDER_DEFINITION_VERSION,
  APP_BUILDER_FIELD_TYPES,
  APP_BUILDER_FORM_OPERATIONS,
  APP_BUILDER_KEY_MAX_LENGTH,
  APP_BUILDER_KEY_PATTERN,
  APP_BUILDER_LABEL_MAX_LENGTH,
  APP_BUILDER_LIMITS,
  APP_BUILDER_PAGE_COMPONENTS,
  APP_BUILDER_PAGE_PARAM_TYPES,
  APP_BUILDER_POLICY_OPERATIONS,
  APP_BUILDER_POLICY_SCOPES,
  APP_BUILDER_RELATED_CREATE_SUCCESS_MODES,
  APP_BUILDER_VIEW_SORT_DIRECTIONS,
  APP_BUILDER_WORKBENCH_AGGREGATIONS,
  APP_BUILDER_WORKBENCH_CHART_AGGREGATIONS,
  APP_BUILDER_WORKBENCH_CHART_TYPES,
  APP_BUILDER_WORKBENCH_TODO_SOURCES,
  APP_BUILDER_WORKBENCH_WIDGET_WIDTHS,
} from './constants';

export const appBuilderKeySchema = z
  .string()
  .min(1)
  .max(APP_BUILDER_KEY_MAX_LENGTH)
  .regex(APP_BUILDER_KEY_PATTERN, `键必须为小写字母开头的 ${APP_BUILDER_KEY_MAX_LENGTH} 位以内小写字母、数字或下划线`);

export const appBuilderLabelSchema = z.string().trim().min(1).max(APP_BUILDER_LABEL_MAX_LENGTH);

export const appBuilderDynamicValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
export type AppBuilderDynamicValue = z.infer<typeof appBuilderDynamicValueSchema>;

const appBuilderOptionSchema = z.string().trim().min(1).max(APP_BUILDER_LIMITS.optionLength);
const appBuilderRolesSchema = z.array(appBuilderKeySchema).max(APP_BUILDER_LIMITS.roleEntries).optional();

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

/** 业务动作输入：独立于模型字段的强类型输入（如调拨目的地、报废原因）。 */
export const appBuilderActionInputSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    type: z.enum(APP_BUILDER_ACTION_INPUT_TYPES),
    required: z.boolean().optional(),
    options: z.array(appBuilderOptionSchema).max(APP_BUILDER_LIMITS.enumOptions).optional(),
    model: appBuilderKeySchema.optional(),
    defaultValue: appBuilderDynamicValueSchema.optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderActionInput' });

export type AppBuilderActionInput = z.infer<typeof appBuilderActionInputSchema>;

export const appBuilderRecordRefSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('main') }).strict(),
    z.object({ kind: z.literal('input'), key: appBuilderKeySchema }).strict(),
    z.object({ kind: z.literal('step'), step: appBuilderKeySchema }).strict(),
  ])
  .meta({ id: 'AppBuilderRecordRef' });

export type AppBuilderRecordRef = z.infer<typeof appBuilderRecordRefSchema>;

export const appBuilderActionValueSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('literal'), value: appBuilderDynamicValueSchema }).strict(),
    z.object({ kind: z.literal('input'), key: appBuilderKeySchema }).strict(),
    z.object({ kind: z.literal('main_field'), field: appBuilderKeySchema }).strict(),
    z.object({ kind: z.literal('main_record') }).strict(),
    z.object({ kind: z.literal('input_record'), key: appBuilderKeySchema }).strict(),
    z.object({ kind: z.literal('step_record'), step: appBuilderKeySchema }).strict(),
  ])
  .meta({ id: 'AppBuilderActionValue' });

export type AppBuilderActionValue = z.infer<typeof appBuilderActionValueSchema>;

export const appBuilderActionConditionSchema = z
  .object({
    source: z.enum(APP_BUILDER_ACTION_CONDITION_SOURCES),
    key: appBuilderKeySchema,
    operator: z.enum(APP_BUILDER_ACTION_CONDITION_OPERATORS),
    value: z
      .union([appBuilderDynamicValueSchema, z.array(appBuilderDynamicValueSchema).max(APP_BUILDER_LIMITS.enumOptions)])
      .optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderActionCondition' });

export type AppBuilderActionCondition = z.infer<typeof appBuilderActionConditionSchema>;

const appBuilderActionStepBaseShape = {
  key: appBuilderKeySchema,
  when: z.array(appBuilderActionConditionSchema).max(APP_BUILDER_LIMITS.actionConditions).optional(),
};
const appBuilderActionValuesSchema = z.record(appBuilderKeySchema, appBuilderActionValueSchema);

export const appBuilderActionStepSchema = z
  .discriminatedUnion('kind', [
    z
      .object({
        ...appBuilderActionStepBaseShape,
        kind: z.literal('create'),
        model: appBuilderKeySchema,
        values: appBuilderActionValuesSchema,
      })
      .strict(),
    z
      .object({
        ...appBuilderActionStepBaseShape,
        kind: z.literal('update'),
        target: appBuilderRecordRefSchema,
        values: appBuilderActionValuesSchema,
      })
      .strict(),
    z
      .object({
        ...appBuilderActionStepBaseShape,
        kind: z.literal('archive'),
        target: appBuilderRecordRefSchema,
      })
      .strict(),
    z
      .object({
        ...appBuilderActionStepBaseShape,
        kind: z.literal('relate'),
        source: appBuilderRecordRefSchema,
        field: appBuilderKeySchema,
        target: appBuilderRecordRefSchema,
      })
      .strict(),
  ])
  .meta({ id: 'AppBuilderActionStep' });

export type AppBuilderActionStep = z.infer<typeof appBuilderActionStepSchema>;

export const appBuilderActionSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    mode: z.enum(APP_BUILDER_ACTION_MODES),
    workflowDefinitionId: z.int().positive().optional(),
    inputs: z.array(appBuilderActionInputSchema).max(APP_BUILDER_LIMITS.actionInputs),
    steps: z.array(appBuilderActionStepSchema).max(APP_BUILDER_LIMITS.actionSteps),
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

/** 表单录入规则：与模型字段的数据约束分离，可覆盖显示名、顺序、分组与交互状态。 */
export const appBuilderFormFieldSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    order: z.int().nonnegative().max(9_999),
    group: z.string().trim().max(APP_BUILDER_LABEL_MAX_LENGTH).optional(),
    hidden: z.boolean(),
    readOnly: z.boolean(),
    required: z.boolean(),
    defaultValue: appBuilderDynamicValueSchema.optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderFormField' });

export type AppBuilderFormField = z.infer<typeof appBuilderFormFieldSchema>;

export const appBuilderFormSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    model: appBuilderKeySchema,
    operation: z.enum(APP_BUILDER_FORM_OPERATIONS),
    actionKey: appBuilderKeySchema.optional(),
    roles: appBuilderRolesSchema,
    fields: z.array(appBuilderFormFieldSchema).max(APP_BUILDER_LIMITS.formFields),
  })
  .strict()
  .meta({ id: 'AppBuilderForm' });

export type AppBuilderForm = z.infer<typeof appBuilderFormSchema>;

/** 通用有类型的页面参数：URL 参数按声明类型解析与序列化，只有已声明且被绑定使用的参数进入运行态。 */
export const appBuilderPageParamSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    type: z.enum(APP_BUILDER_PAGE_PARAM_TYPES),
    required: z.boolean().optional(),
    model: appBuilderKeySchema.optional(),
    options: z.array(appBuilderOptionSchema).max(APP_BUILDER_LIMITS.enumOptions).optional(),
    defaultValue: appBuilderDynamicValueSchema.optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderPageParam' });

export type AppBuilderPageParam = z.infer<typeof appBuilderPageParamSchema>;

/** 目标表单绑定：把页面参数注入表单模型的字段（只读上下文字段，不能由提交值覆盖）。 */
export const appBuilderPageParamBindingSchema = z
  .object({
    param: appBuilderKeySchema,
    field: appBuilderKeySchema,
  })
  .strict()
  .meta({ id: 'AppBuilderPageParamBinding' });

export type AppBuilderPageParamBinding = z.infer<typeof appBuilderPageParamBindingSchema>;

/** 详情页关联记录列表：绑定子模型、子模型指向当前父模型的关联字段及子模型查询视图。 */
export const appBuilderRelatedListSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    model: appBuilderKeySchema,
    relationField: appBuilderKeySchema,
    viewKey: appBuilderKeySchema,
    roles: appBuilderRolesSchema,
    createFormKey: appBuilderKeySchema.optional(),
    detailPageKey: appBuilderKeySchema.optional(),
    createSuccess: z.enum(APP_BUILDER_RELATED_CREATE_SUCCESS_MODES).optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderRelatedList' });

export type AppBuilderRelatedList = z.infer<typeof appBuilderRelatedListSchema>;

export const appBuilderWorkbenchMetricWidgetSchema = z
  .object({
    key: appBuilderKeySchema,
    title: appBuilderLabelSchema,
    kind: z.literal('metric'),
    width: z.enum(APP_BUILDER_WORKBENCH_WIDGET_WIDTHS).optional(),
    model: appBuilderKeySchema,
    viewKey: appBuilderKeySchema.optional(),
    aggregation: z.enum(APP_BUILDER_WORKBENCH_AGGREGATIONS),
    field: appBuilderKeySchema.optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderWorkbenchMetricWidget' });

export type AppBuilderWorkbenchMetricWidget = z.infer<typeof appBuilderWorkbenchMetricWidgetSchema>;

export const appBuilderWorkbenchChartWidgetSchema = z
  .object({
    key: appBuilderKeySchema,
    title: appBuilderLabelSchema,
    kind: z.literal('chart'),
    width: z.enum(APP_BUILDER_WORKBENCH_WIDGET_WIDTHS).optional(),
    model: appBuilderKeySchema,
    viewKey: appBuilderKeySchema.optional(),
    chartType: z.enum(APP_BUILDER_WORKBENCH_CHART_TYPES),
    groupBy: appBuilderKeySchema,
    aggregation: z.enum(APP_BUILDER_WORKBENCH_CHART_AGGREGATIONS),
    field: appBuilderKeySchema.optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderWorkbenchChartWidget' });

export type AppBuilderWorkbenchChartWidget = z.infer<typeof appBuilderWorkbenchChartWidgetSchema>;

export const appBuilderWorkbenchTodosWidgetSchema = z
  .object({
    key: appBuilderKeySchema,
    title: appBuilderLabelSchema,
    kind: z.literal('todos'),
    width: z.enum(APP_BUILDER_WORKBENCH_WIDGET_WIDTHS).optional(),
    source: z.enum(APP_BUILDER_WORKBENCH_TODO_SOURCES).optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderWorkbenchTodosWidget' });

export type AppBuilderWorkbenchTodosWidget = z.infer<typeof appBuilderWorkbenchTodosWidgetSchema>;

export const appBuilderWorkbenchWidgetSchema = z
  .discriminatedUnion('kind', [
    appBuilderWorkbenchMetricWidgetSchema,
    appBuilderWorkbenchChartWidgetSchema,
    appBuilderWorkbenchTodosWidgetSchema,
  ])
  .meta({ id: 'AppBuilderWorkbenchWidget' });

export type AppBuilderWorkbenchWidget = z.infer<typeof appBuilderWorkbenchWidgetSchema>;

export const appBuilderWorkbenchSchema = z
  .object({
    widgets: z.array(appBuilderWorkbenchWidgetSchema).max(APP_BUILDER_LIMITS.workbenchWidgets),
  })
  .strict()
  .meta({ id: 'AppBuilderWorkbench' });

export type AppBuilderWorkbench = z.infer<typeof appBuilderWorkbenchSchema>;

export const appBuilderPageSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    component: z.enum(APP_BUILDER_PAGE_COMPONENTS),
    model: appBuilderKeySchema.optional(),
    roles: appBuilderRolesSchema,
    viewKey: appBuilderKeySchema.optional(),
    formKey: appBuilderKeySchema.optional(),
    createFormKey: appBuilderKeySchema.optional(),
    editFormKey: appBuilderKeySchema.optional(),
    actionFormKeys: z.array(appBuilderKeySchema).max(APP_BUILDER_LIMITS.pageActionForms).optional(),
    detailPageKey: appBuilderKeySchema.optional(),
    params: z.array(appBuilderPageParamSchema).max(APP_BUILDER_LIMITS.pageParams).optional(),
    paramBindings: z.array(appBuilderPageParamBindingSchema).max(APP_BUILDER_LIMITS.pageParamBindings).optional(),
    relatedLists: z.array(appBuilderRelatedListSchema).max(APP_BUILDER_LIMITS.relatedLists).optional(),
    workbench: appBuilderWorkbenchSchema.optional(),
  })
  .strict()
  .meta({ id: 'AppBuilderPage' });

export type AppBuilderPage = z.infer<typeof appBuilderPageSchema>;

export const appBuilderNavigationSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    pageKey: appBuilderKeySchema,
    roles: appBuilderRolesSchema,
  })
  .strict()
  .meta({ id: 'AppBuilderNavigation' });

export type AppBuilderNavigation = z.infer<typeof appBuilderNavigationSchema>;

export const appBuilderHomeRoleEntrySchema = z
  .object({
    role: appBuilderKeySchema,
    pageKey: appBuilderKeySchema,
  })
  .strict()
  .meta({ id: 'AppBuilderHomeRoleEntry' });

export type AppBuilderHomeRoleEntry = z.infer<typeof appBuilderHomeRoleEntrySchema>;

export const appBuilderHomeSchema = z
  .object({
    defaultPageKey: appBuilderKeySchema,
    roleEntries: z.array(appBuilderHomeRoleEntrySchema).max(APP_BUILDER_LIMITS.roleEntries),
  })
  .strict()
  .meta({ id: 'AppBuilderHome' });

export type AppBuilderHome = z.infer<typeof appBuilderHomeSchema>;

export const appBuilderDefinitionSchema = z
  .object({
    schemaVersion: z.literal(APP_BUILDER_DEFINITION_VERSION),
    models: z.array(appBuilderModelSchema).max(APP_BUILDER_LIMITS.models),
    forms: z.array(appBuilderFormSchema).max(APP_BUILDER_LIMITS.forms),
    pages: z.array(appBuilderPageSchema).max(APP_BUILDER_LIMITS.pages),
    navigation: z.array(appBuilderNavigationSchema).max(APP_BUILDER_LIMITS.navigation),
    home: appBuilderHomeSchema,
  })
  .strict()
  .meta({ id: 'AppBuilderDefinition' });

export type AppBuilderDefinition = z.infer<typeof appBuilderDefinitionSchema>;

export function createEmptyAppBuilderDefinition(): AppBuilderDefinition {
  return {
    schemaVersion: APP_BUILDER_DEFINITION_VERSION,
    models: [],
    forms: [],
    pages: [],
    navigation: [],
    home: { defaultPageKey: 'home', roleEntries: [] },
  };
}

/** 应用定义声明的全部角色码：模型数据策略 + 页面 / 表单 / 菜单 / 角色入口。 */
export function collectAppBuilderRoles(definition: AppBuilderDefinition): string[] {
  const roles = new Set<string>();
  for (const model of definition.models) for (const policy of model.policies) roles.add(policy.role);
  for (const form of definition.forms) for (const role of form.roles ?? []) roles.add(role);
  for (const page of definition.pages) {
    for (const role of page.roles ?? []) roles.add(role);
    for (const related of page.relatedLists ?? []) for (const role of related.roles ?? []) roles.add(role);
  }
  for (const item of definition.navigation) for (const role of item.roles ?? []) roles.add(role);
  for (const entry of definition.home.roleEntries) roles.add(entry.role);
  return [...roles].sort();
}

export function remapAppBuilderRoles(
  definition: AppBuilderDefinition,
  roleMap: ReadonlyMap<string, string>,
): AppBuilderDefinition {
  const mapRole = (role: string) => roleMap.get(role) ?? role;
  const mapRoles = (roles: string[] | undefined) => roles?.map(mapRole);
  return {
    ...definition,
    models: definition.models.map((model) => ({
      ...model,
      policies: model.policies.map((policy) => ({ ...policy, role: mapRole(policy.role) })),
    })),
    forms: definition.forms.map((form) => ({ ...form, roles: mapRoles(form.roles) })),
    pages: definition.pages.map((page) => ({
      ...page,
      roles: mapRoles(page.roles),
      relatedLists: page.relatedLists?.map((related) => ({ ...related, roles: mapRoles(related.roles) })),
    })),
    navigation: definition.navigation.map((item) => ({ ...item, roles: mapRoles(item.roles) })),
    home: {
      ...definition.home,
      roleEntries: definition.home.roleEntries.map((entry) => ({ ...entry, role: mapRole(entry.role) })),
    },
  };
}
