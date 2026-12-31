import type { AppBuilderDefinition, AppBuilderDynamicValue, AppBuilderField, AppBuilderForm } from './definition';
import { appBuilderDefinitionSchema } from './definition';
import { appBuilderActionInputTypeSpec, matchesAppBuilderTypeSpec } from './action-rules';
import { APP_BUILDER_WORKBENCH_CHART_AGGREGATIONS, APP_BUILDER_WORKBENCH_GROUPABLE_FIELD_TYPES } from './constants';
import { validateModelActions } from './definition-action-validation';
import {
  collectNonRelatedRoles,
  pushDuplicateIssues,
  validatePageParamsAndBindings,
  validatePageRelatedLists,
} from './definition-page-validation';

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

function defaultMatchesField(field: AppBuilderField, value: AppBuilderDynamicValue): boolean {
  if (value === null) return true;
  switch (field.type) {
    case 'text':
      return typeof value === 'string';
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value) && value >= -2_147_483_648 && value <= 2_147_483_647;
    case 'decimal':
      return (
        (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && /^-?\d{1,18}(?:\.\d{1,6})?$/.test(value.trim()))
      );
    case 'boolean':
      return typeof value === 'boolean';
    case 'date':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
    case 'enum':
      return typeof value === 'string' && (field.options ?? []).includes(value);
    case 'relation':
      return typeof value === 'number' && Number.isInteger(value) && value > 0;
    default:
      return false;
  }
}

function validateModelSection(definition: AppBuilderDefinition, issues: AppBuilderDefinitionIssue[]) {
  if (definition.models.length === 0) {
    issues.push({ path: 'models', code: 'empty_models', message: '至少需要定义一个业务模型' });
    return;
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
  const modelsByKey = new Map<string, AppBuilderDefinition['models'][number]>();
  for (const model of definition.models) if (!modelsByKey.has(model.key)) modelsByKey.set(model.key, model);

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

    validateModelActions({ definition, model, modelIndex, modelsByKey, issues });
  }
}

function validateFormSection(definition: AppBuilderDefinition, issues: AppBuilderDefinitionIssue[]) {
  const modelsByKey = new Map(definition.models.map((model) => [model.key, model]));
  const formKeys = new Set<string>();
  for (const [formIndex, form] of definition.forms.entries()) {
    const formPath = `forms[${formIndex}]`;
    if (formKeys.has(form.key)) {
      issues.push({ path: `${formPath}.key`, code: 'duplicate_form_key', message: `表单键「${form.key}」重复` });
    }
    formKeys.add(form.key);
    pushDuplicateIssues(form.roles ?? [], `${formPath}.roles`, 'duplicate_form_role', '表单角色', issues);
    const model = modelsByKey.get(form.model);
    if (!model) {
      issues.push({
        path: `${formPath}.model`,
        code: 'unknown_form_model',
        message: `表单引用的模型「${form.model}」不存在`,
      });
    }
    const actionField =
      form.operation === 'action' && form.actionKey && model
        ? model.actions.find((item) => item.key === form.actionKey)
        : undefined;
    if (form.operation === 'action') {
      if (!form.actionKey) {
        issues.push({
          path: `${formPath}.actionKey`,
          code: 'form_action_required',
          message: '业务动作表单必须绑定动作键',
        });
      } else if (model) {
        if (!actionField) {
          issues.push({
            path: `${formPath}.actionKey`,
            code: 'unknown_form_action',
            message: `表单绑定的动作「${form.actionKey}」不存在`,
          });
        }
      }
    } else if (form.actionKey) {
      issues.push({
        path: `${formPath}.actionKey`,
        code: 'form_action_key_not_allowed',
        message: '只有业务动作表单可以绑定 actionKey',
      });
    }
    if (form.operation !== 'action' && form.fields.length === 0) {
      issues.push({
        path: `${formPath}.fields`,
        code: 'form_fields_required',
        message: '新增或编辑表单至少需要配置一个字段',
      });
    }
    const fieldKeys = new Set<string>();
    for (const [fieldIndex, formField] of form.fields.entries()) {
      const fieldPath = `${formPath}.fields[${fieldIndex}]`;
      if (fieldKeys.has(formField.key)) {
        issues.push({
          path: `${fieldPath}.key`,
          code: 'duplicate_form_field_key',
          message: `表单字段「${formField.key}」重复`,
        });
      }
      fieldKeys.add(formField.key);
      if (form.operation === 'action') {
        if (actionField) {
          const actionInput = actionField.inputs.find((input) => input.key === formField.key);
          if (!actionInput) {
            issues.push({
              path: `${fieldPath}.key`,
              code: 'unknown_form_action_input',
              message: `表单输入「${formField.key}」不存在于动作「${actionField.label}」中`,
            });
          } else if (
            formField.defaultValue !== undefined &&
            !matchesAppBuilderTypeSpec(appBuilderActionInputTypeSpec(actionInput), formField.defaultValue, {
              allowNull: true,
            })
          ) {
            issues.push({
              path: `${fieldPath}.defaultValue`,
              code: 'invalid_form_default_value',
              message: `输入「${actionInput.label}」的默认值与类型不匹配`,
            });
          }
        }
        continue;
      }
      const modelField = model?.fields.find((field) => field.key === formField.key);
      if (model && !modelField) {
        issues.push({
          path: `${fieldPath}.key`,
          code: 'unknown_form_field',
          message: `表单字段「${formField.key}」不存在于模型「${model.label}」中`,
        });
      }
      if (modelField && formField.defaultValue !== undefined) {
        if (!defaultMatchesField(modelField, formField.defaultValue)) {
          issues.push({
            path: `${fieldPath}.defaultValue`,
            code: 'invalid_form_default_value',
            message: `字段「${modelField.label}」的默认值与字段类型不匹配`,
          });
        }
      }
    }
    if (form.operation === 'action' && actionField) {
      for (const input of actionField.inputs) {
        if (!input.required || input.defaultValue !== undefined) continue;
        if (!fieldKeys.has(input.key)) {
          issues.push({
            path: `${formPath}.fields`,
            code: 'action_form_missing_input',
            message: `动作表单缺少必填输入「${input.label}」`,
          });
        }
      }
    }
  }
}

function validatePageFormRef(
  fieldPath: string,
  formKey: string | undefined,
  expected: 'create' | 'edit' | 'action' | 'any',
  modelKey: string,
  formsByKey: ReadonlyMap<string, AppBuilderForm>,
  issues: AppBuilderDefinitionIssue[],
) {
  if (!formKey) return;
  const form = formsByKey.get(formKey);
  if (!form) {
    issues.push({
      path: fieldPath,
      code: 'unknown_page_form',
      message: `页面引用的表单「${formKey}」不存在`,
    });
    return;
  }
  if (form.model !== modelKey) {
    issues.push({
      path: fieldPath,
      code: 'page_form_model_mismatch',
      message: `页面引用的表单「${formKey}」不属于当前页面模型`,
    });
  }
  if (expected !== 'any' && form.operation !== expected) {
    const labels = { create: '新增', edit: '编辑', action: '业务动作' } as const;
    issues.push({
      path: fieldPath,
      code: 'page_form_operation_mismatch',
      message: `此处需要${labels[expected]}表单，「${formKey}」类型不匹配`,
    });
  }
}

function validatePageWorkbench(
  modelByKey: ReadonlyMap<string, AppBuilderDefinition['models'][number]>,
  page: AppBuilderDefinition['pages'][number],
  pageIndex: number,
  issues: AppBuilderDefinitionIssue[],
) {
  const pagePath = `pages[${pageIndex}]`;
  if (!page.workbench) return;
  const seenKeys = new Set<string>();
  for (const [widgetIndex, widget] of page.workbench.widgets.entries()) {
    const widgetPath = `${pagePath}.workbench.widgets[${widgetIndex}]`;
    if (seenKeys.has(widget.key)) {
      issues.push({
        path: `${widgetPath}.key`,
        code: 'duplicate_workbench_widget',
        message: `工作台组件键「${widget.key}」重复`,
      });
    }
    seenKeys.add(widget.key);
    if (widget.kind === 'todos') continue;
    const model = modelByKey.get(widget.model);
    if (!model) {
      issues.push({
        path: `${widgetPath}.model`,
        code: 'unknown_workbench_model',
        message: `工作台组件引用的模型「${widget.model}」不存在`,
      });
    }
    if (widget.viewKey && model && !model.views.some((view) => view.key === widget.viewKey)) {
      issues.push({
        path: `${widgetPath}.viewKey`,
        code: 'unknown_workbench_view',
        message: `工作台组件引用的视图「${widget.viewKey}」不存在于模型「${model.label}」`,
      });
    }
    const allowedAggregations: readonly string[] =
      widget.kind === 'chart' ? APP_BUILDER_WORKBENCH_CHART_AGGREGATIONS : ['count', 'sum', 'avg', 'min', 'max'];
    if (!allowedAggregations.includes(widget.aggregation)) {
      issues.push({
        path: `${widgetPath}.aggregation`,
        code: 'workbench_aggregation_unsupported',
        message: `工作台组件不支持聚合方式「${widget.aggregation}」`,
      });
    }
    if (widget.aggregation === 'count') {
      if (widget.field) {
        issues.push({
          path: `${widgetPath}.field`,
          code: 'workbench_field_not_allowed',
          message: '计数聚合不能配置数值字段',
        });
      }
    } else if (!widget.field) {
      issues.push({
        path: `${widgetPath}.field`,
        code: 'workbench_numeric_field_required',
        message: '数值聚合必须选择整数字段或小数字段',
      });
    } else if (model) {
      const field = model.fields.find((item) => item.key === widget.field);
      if (!field) {
        issues.push({
          path: `${widgetPath}.field`,
          code: 'unknown_workbench_field',
          message: `工作台组件引用的字段「${widget.field}」不存在于模型「${model.label}」`,
        });
      } else if (field.type !== 'integer' && field.type !== 'decimal') {
        issues.push({
          path: `${widgetPath}.field`,
          code: 'workbench_numeric_field_required',
          message: `工作台组件字段「${field.label}」必须是整数字段或小数字段`,
        });
      }
    }
    if (widget.kind === 'chart' && model) {
      const groupField = model.fields.find((item) => item.key === widget.groupBy);
      if (!groupField) {
        issues.push({
          path: `${widgetPath}.groupBy`,
          code: 'unknown_workbench_group_field',
          message: `工作台图表分组字段「${widget.groupBy}」不存在于模型「${model.label}」`,
        });
      } else if (!(APP_BUILDER_WORKBENCH_GROUPABLE_FIELD_TYPES as readonly string[]).includes(groupField.type)) {
        issues.push({
          path: `${widgetPath}.groupBy`,
          code: 'workbench_group_field_unsupported',
          message: `工作台图表不能按字段「${groupField.label}」分组`,
        });
      }
    }
  }
}

function validatePageSection(definition: AppBuilderDefinition, issues: AppBuilderDefinitionIssue[]) {
  if (definition.pages.length === 0) {
    issues.push({ path: 'pages', code: 'empty_pages', message: '至少需要定义一个页面' });
  }
  const modelsByKey = new Map(definition.models.map((model) => [model.key, model]));
  const formsByKey = new Map(definition.forms.map((form) => [form.key, form]));
  const pagesByKey = new Map(definition.pages.map((page) => [page.key, page]));
  const knownRoles = collectNonRelatedRoles(definition);
  const pageKeys = new Set<string>();
  for (const [pageIndex, page] of definition.pages.entries()) {
    const pagePath = `pages[${pageIndex}]`;
    if (pageKeys.has(page.key)) {
      issues.push({ path: `${pagePath}.key`, code: 'duplicate_page_key', message: `页面键「${page.key}」重复` });
    }
    pageKeys.add(page.key);
    pushDuplicateIssues(page.roles ?? [], `${pagePath}.roles`, 'duplicate_page_role', '页面角色', issues);
    if (page.component === 'workbench') {
      if (page.model) {
        issues.push({
          path: `${pagePath}.model`,
          code: 'workbench_model_not_allowed',
          message: '工作台页面不绑定单一模型，请在组件中分别选择数据模型',
        });
      }
      if (page.relatedLists?.length) {
        issues.push({
          path: `${pagePath}.relatedLists`,
          code: 'workbench_related_lists_not_allowed',
          message: '工作台页面不能配置关联记录列表',
        });
      }
      validatePageWorkbench(modelsByKey, page, pageIndex, issues);
      continue;
    }
    const modelKey = page.model ?? '';
    const model = modelKey ? modelsByKey.get(modelKey) : undefined;
    if (!modelKey) {
      issues.push({
        path: `${pagePath}.model`,
        code: 'page_model_required',
        message: '列表、详情或表单页面必须绑定模型',
      });
    } else if (!model) {
      issues.push({
        path: `${pagePath}.model`,
        code: 'unknown_page_model',
        message: `页面引用的模型「${modelKey}」不存在`,
      });
    }
    if (page.workbench) {
      issues.push({
        path: `${pagePath}.workbench`,
        code: 'workbench_config_not_allowed',
        message: '只有工作台页面可以配置工作台组件',
      });
    }
    if (page.component === 'list') {
      if (!page.viewKey) {
        issues.push({
          path: `${pagePath}.viewKey`,
          code: 'page_view_required',
          message: '列表页面必须选择列表视图',
        });
      } else if (model && !model.views.some((view) => view.key === page.viewKey)) {
        issues.push({
          path: `${pagePath}.viewKey`,
          code: 'unknown_page_view',
          message: `列表页面引用的视图「${page.viewKey}」不存在于当前模型`,
        });
      }
      validatePageFormRef(`${pagePath}.createFormKey`, page.createFormKey, 'create', modelKey, formsByKey, issues);
      validatePageFormRef(`${pagePath}.editFormKey`, page.editFormKey, 'edit', modelKey, formsByKey, issues);
      validatePageFormRef(`${pagePath}.formKey`, page.formKey, 'any', modelKey, formsByKey, issues);
      if (page.detailPageKey) {
        const target = pagesByKey.get(page.detailPageKey);
        if (!target) {
          issues.push({
            path: `${pagePath}.detailPageKey`,
            code: 'unknown_detail_page',
            message: `页面引用的详情页「${page.detailPageKey}」不存在`,
          });
        } else if (target.component !== 'detail') {
          issues.push({
            path: `${pagePath}.detailPageKey`,
            code: 'detail_page_component_mismatch',
            message: `页面引用的「${page.detailPageKey}」不是详情页`,
          });
        } else if (target.model !== modelKey) {
          issues.push({
            path: `${pagePath}.detailPageKey`,
            code: 'detail_page_model_mismatch',
            message: `详情页「${page.detailPageKey}」与列表页模型不一致`,
          });
        }
      }
    } else if (page.component === 'detail') {
      validatePageFormRef(`${pagePath}.formKey`, page.formKey, 'any', modelKey, formsByKey, issues);
      validatePageFormRef(`${pagePath}.editFormKey`, page.editFormKey, 'edit', modelKey, formsByKey, issues);
    } else if (!page.formKey) {
      issues.push({
        path: `${pagePath}.formKey`,
        code: 'page_form_required',
        message: '表单页面必须选择表单',
      });
    } else {
      validatePageFormRef(`${pagePath}.formKey`, page.formKey, 'any', modelKey, formsByKey, issues);
    }
    const actionFormKeys = page.actionFormKeys ?? [];
    pushDuplicateIssues(
      actionFormKeys,
      `${pagePath}.actionFormKeys`,
      'duplicate_page_action_form',
      '页面动作表单',
      issues,
    );
    for (const [formIndex, formKey] of actionFormKeys.entries()) {
      validatePageFormRef(`${pagePath}.actionFormKeys[${formIndex}]`, formKey, 'action', modelKey, formsByKey, issues);
    }
    validatePageParamsAndBindings(definition, page, pageIndex, model, formsByKey, issues);
    validatePageRelatedLists(
      definition,
      { ...page, model: modelKey },
      pageIndex,
      modelsByKey,
      formsByKey,
      pagesByKey,
      knownRoles,
      issues,
    );
  }
}

function validateNavigationAndHome(definition: AppBuilderDefinition, issues: AppBuilderDefinitionIssue[]) {
  const pageKeys = new Set(definition.pages.map((page) => page.key));
  const navigationKeys = new Set<string>();
  for (const [navIndex, item] of definition.navigation.entries()) {
    const navPath = `navigation[${navIndex}]`;
    if (navigationKeys.has(item.key)) {
      issues.push({
        path: `${navPath}.key`,
        code: 'duplicate_navigation_key',
        message: `菜单键「${item.key}」重复`,
      });
    }
    navigationKeys.add(item.key);
    pushDuplicateIssues(item.roles ?? [], `${navPath}.roles`, 'duplicate_navigation_role', '菜单角色', issues);
    if (!pageKeys.has(item.pageKey)) {
      issues.push({
        path: `${navPath}.pageKey`,
        code: 'unknown_navigation_page',
        message: `菜单引用的页面「${item.pageKey}」不存在`,
      });
    }
  }
  if (!pageKeys.has(definition.home.defaultPageKey)) {
    issues.push({
      path: 'home.defaultPageKey',
      code: 'unknown_home_page',
      message: `默认首页「${definition.home.defaultPageKey}」不存在`,
    });
  }
  const entryRoles = new Set<string>();
  for (const [entryIndex, entry] of definition.home.roleEntries.entries()) {
    const entryPath = `home.roleEntries[${entryIndex}]`;
    if (entryRoles.has(entry.role)) {
      issues.push({
        path: `${entryPath}.role`,
        code: 'duplicate_home_role_entry',
        message: `角色「${entry.role}」的首页入口重复`,
      });
    }
    entryRoles.add(entry.role);
    if (!pageKeys.has(entry.pageKey)) {
      issues.push({
        path: `${entryPath}.pageKey`,
        code: 'unknown_role_home_page',
        message: `角色首页引用的页面「${entry.pageKey}」不存在`,
      });
    }
  }
}

function collectDefinitionIssues(definition: AppBuilderDefinition): AppBuilderDefinitionIssue[] {
  const issues: AppBuilderDefinitionIssue[] = [];
  if (definition.models.length === 0) {
    issues.push({ path: 'models', code: 'empty_models', message: '至少需要定义一个业务模型' });
    return issues;
  }
  validateModelSection(definition, issues);
  validateFormSection(definition, issues);
  validatePageSection(definition, issues);
  validateNavigationAndHome(definition, issues);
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
