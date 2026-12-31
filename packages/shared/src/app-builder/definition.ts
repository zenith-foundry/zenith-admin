import * as z from 'zod';
import {
  APP_BUILDER_ACTION_KINDS,
  APP_BUILDER_DEFINITION_VERSION,
  APP_BUILDER_FIELD_TYPES,
  APP_BUILDER_FORM_OPERATIONS,
  APP_BUILDER_KEY_MAX_LENGTH,
  APP_BUILDER_KEY_PATTERN,
  APP_BUILDER_LABEL_MAX_LENGTH,
  APP_BUILDER_LIMITS,
  APP_BUILDER_PAGE_COMPONENTS,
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

export const appBuilderPageSchema = z
  .object({
    key: appBuilderKeySchema,
    label: appBuilderLabelSchema,
    component: z.enum(APP_BUILDER_PAGE_COMPONENTS),
    model: appBuilderKeySchema,
    roles: appBuilderRolesSchema,
    viewKey: appBuilderKeySchema.optional(),
    formKey: appBuilderKeySchema.optional(),
    createFormKey: appBuilderKeySchema.optional(),
    editFormKey: appBuilderKeySchema.optional(),
    actionFormKeys: z.array(appBuilderKeySchema).max(APP_BUILDER_LIMITS.pageActionForms).optional(),
    detailPageKey: appBuilderKeySchema.optional(),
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
  for (const page of definition.pages) for (const role of page.roles ?? []) roles.add(role);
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
    pages: definition.pages.map((page) => ({ ...page, roles: mapRoles(page.roles) })),
    navigation: definition.navigation.map((item) => ({ ...item, roles: mapRoles(item.roles) })),
    home: {
      ...definition.home,
      roleEntries: definition.home.roleEntries.map((entry) => ({ ...entry, role: mapRole(entry.role) })),
    },
  };
}
