import type {
  AppBuilderDefinition,
  AppBuilderDynamicValue,
  AppBuilderField,
  AppBuilderForm,
  AppBuilderPage,
  AppBuilderPageParam,
} from './definition';
import type { AppBuilderDefinitionIssue } from './definition-compiler';
import { APP_BUILDER_RESERVED_PAGE_PARAM_KEYS } from './page-context';

export function pushDuplicateIssues(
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

function paramDefaultMatches(param: AppBuilderPageParam, value: AppBuilderDynamicValue): boolean {
  if (value === null) return true;
  switch (param.type) {
    case 'text':
    case 'decimal':
    case 'date':
      return typeof value === 'string';
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'enum':
      return typeof value === 'string' && (param.options ?? []).includes(value);
    case 'record':
      return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
    default:
      return false;
  }
}

function paramFieldMatches(
  param: AppBuilderPageParam,
  field: AppBuilderField,
  paramModel: string | undefined,
): { ok: boolean; reason: string } {
  if (param.type === 'record') {
    if (field.type !== 'relation' || !paramModel || field.targetModel !== paramModel) {
      return { ok: false, reason: `record 参数需要绑定到指向模型「${paramModel ?? '?'}」的关联字段` };
    }
    return { ok: true, reason: '' };
  }
  if (param.type === 'enum') {
    if (field.type !== 'enum') return { ok: false, reason: 'enum 参数只能绑定到枚举字段' };
    const fieldOptions = new Set(field.options ?? []);
    if (!(param.options ?? []).length || (param.options ?? []).some((option) => !fieldOptions.has(option))) {
      return { ok: false, reason: 'enum 参数选项必须包含于目标枚举字段选项' };
    }
    return { ok: true, reason: '' };
  }
  if (field.type !== param.type) {
    return { ok: false, reason: `${param.type} 参数与目标字段类型「${field.type}」不匹配` };
  }
  return { ok: true, reason: '' };
}

export function collectNonRelatedRoles(definition: AppBuilderDefinition): Set<string> {
  const roles = new Set<string>();
  for (const model of definition.models) for (const policy of model.policies) roles.add(policy.role);
  for (const form of definition.forms) for (const role of form.roles ?? []) roles.add(role);
  for (const page of definition.pages) for (const role of page.roles ?? []) roles.add(role);
  for (const item of definition.navigation) for (const role of item.roles ?? []) roles.add(role);
  for (const entry of definition.home.roleEntries) roles.add(entry.role);
  return roles;
}

export function validatePageParamsAndBindings(
  definition: AppBuilderDefinition,
  page: AppBuilderPage,
  pageIndex: number,
  model: AppBuilderDefinition['models'][number] | undefined,
  formsByKey: ReadonlyMap<string, AppBuilderForm>,
  issues: AppBuilderDefinitionIssue[],
) {
  const pagePath = `pages[${pageIndex}]`;
  const params = page.params ?? [];
  const bindings = page.paramBindings ?? [];
  if (params.length === 0 && bindings.length === 0) return;
  const paramByKey = new Map<string, AppBuilderPageParam>();
  const reserved = new Set<string>(APP_BUILDER_RESERVED_PAGE_PARAM_KEYS);
  for (const [paramIndex, param] of params.entries()) {
    const paramPath = `${pagePath}.params[${paramIndex}]`;
    if (paramByKey.has(param.key)) {
      issues.push({
        path: `${paramPath}.key`,
        code: 'duplicate_page_param',
        message: `页面参数「${param.key}」重复`,
      });
    }
    paramByKey.set(param.key, param);
    if (reserved.has(param.key)) {
      issues.push({
        path: `${paramPath}.key`,
        code: 'reserved_page_param',
        message: `页面参数键「${param.key}」为系统保留参数`,
      });
    }
    if (param.type === 'enum') {
      if (!param.options?.length) {
        issues.push({
          path: `${paramPath}.options`,
          code: 'page_param_enum_options_required',
          message: '枚举页面参数至少需要一个选项',
        });
      } else {
        pushDuplicateIssues(
          param.options,
          `${paramPath}.options`,
          'duplicate_page_param_option',
          '页面参数选项',
          issues,
        );
      }
    } else if (param.options) {
      issues.push({
        path: `${paramPath}.options`,
        code: 'page_param_options_not_allowed',
        message: '只有枚举页面参数可以声明 options',
      });
    }
    if (param.type === 'record') {
      if (!param.model) {
        issues.push({
          path: `${paramPath}.model`,
          code: 'page_param_model_required',
          message: 'record 类型页面参数必须声明目标模型',
        });
      } else if (!definition.models.some((item) => item.key === param.model)) {
        issues.push({
          path: `${paramPath}.model`,
          code: 'unknown_page_param_model',
          message: `页面参数引用的模型「${param.model}」不存在`,
        });
      }
    } else if (param.model) {
      issues.push({
        path: `${paramPath}.model`,
        code: 'page_param_model_not_allowed',
        message: '只有 record 类型页面参数可以声明 model',
      });
    }
    if (param.defaultValue !== undefined && !paramDefaultMatches(param, param.defaultValue)) {
      issues.push({
        path: `${paramPath}.defaultValue`,
        code: 'invalid_page_param_default',
        message: `页面参数「${param.label}」的默认值与类型不匹配`,
      });
    }
  }

  if (bindings.length === 0) {
    for (const [paramIndex, param] of params.entries()) {
      issues.push({
        path: `${pagePath}.params[${paramIndex}]`,
        code: 'unused_page_param',
        message: `页面参数「${param.label}」未绑定到目标表单字段`,
      });
    }
    return;
  }
  if (page.component !== 'form') {
    issues.push({
      path: `${pagePath}.paramBindings`,
      code: 'page_param_binding_not_allowed',
      message: '只有表单页面可以配置参数与目标表单字段的绑定',
    });
  }
  const form = page.formKey ? formsByKey.get(page.formKey) : undefined;
  if (page.component === 'form' && form?.operation !== 'create') {
    issues.push({
      path: `${pagePath}.paramBindings`,
      code: 'page_param_binding_requires_create_form',
      message: '页面参数绑定只支持新增表单，避免编辑或动作被上下文覆盖',
    });
  }
  const usedParams = new Set<string>();
  const usedFields = new Set<string>();
  const modelFields = model?.fields ?? [];
  for (const [bindingIndex, binding] of bindings.entries()) {
    const bindingPath = `${pagePath}.paramBindings[${bindingIndex}]`;
    const param = paramByKey.get(binding.param);
    if (!param) {
      issues.push({
        path: `${bindingPath}.param`,
        code: 'unknown_page_param',
        message: `绑定引用的页面参数「${binding.param}」未声明`,
      });
    } else {
      usedParams.add(binding.param);
    }
    if (usedFields.has(binding.field)) {
      issues.push({
        path: `${bindingPath}.field`,
        code: 'duplicate_page_param_field',
        message: `目标字段「${binding.field}」只能绑定一个页面参数`,
      });
    }
    usedFields.add(binding.field);
    const field = modelFields.find((item) => item.key === binding.field);
    if (!field) {
      if (model) {
        issues.push({
          path: `${bindingPath}.field`,
          code: 'unknown_page_param_field',
          message: `绑定字段「${binding.field}」不存在于当前页面模型`,
        });
      }
    } else if (param) {
      const match = paramFieldMatches(param, field, param.model);
      if (!match.ok) {
        issues.push({
          path: `${bindingPath}.field`,
          code: 'page_param_field_type_mismatch',
          message: match.reason,
        });
      }
    }
  }
  for (const [paramIndex, param] of params.entries()) {
    if (!usedParams.has(param.key)) {
      issues.push({
        path: `${pagePath}.params[${paramIndex}]`,
        code: 'unused_page_param',
        message: `页面参数「${param.label}」未绑定到目标表单字段`,
      });
    }
  }
}

export function validatePageRelatedLists(
  definition: AppBuilderDefinition,
  page: AppBuilderPage,
  pageIndex: number,
  modelsByKey: ReadonlyMap<string, AppBuilderDefinition['models'][number]>,
  formsByKey: ReadonlyMap<string, AppBuilderForm>,
  pagesByKey: ReadonlyMap<string, AppBuilderPage>,
  knownRoles: ReadonlySet<string>,
  issues: AppBuilderDefinitionIssue[],
) {
  const pagePath = `pages[${pageIndex}]`;
  const pageModelKey = page.model ?? '';
  const relatedLists = page.relatedLists ?? [];
  if (relatedLists.length === 0) return;
  if (page.component !== 'detail') {
    issues.push({
      path: `${pagePath}.relatedLists`,
      code: 'related_list_requires_detail',
      message: '只有标准详情页可以配置关联记录列表',
    });
  }
  const seenKeys = new Set<string>();
  for (const [relatedIndex, related] of relatedLists.entries()) {
    const relatedPath = `${pagePath}.relatedLists[${relatedIndex}]`;
    if (seenKeys.has(related.key)) {
      issues.push({
        path: `${relatedPath}.key`,
        code: 'duplicate_related_list_key',
        message: `关联列表键「${related.key}」重复`,
      });
    }
    seenKeys.add(related.key);
    pushDuplicateIssues(
      related.roles ?? [],
      `${relatedPath}.roles`,
      'duplicate_related_list_role',
      '关联列表角色',
      issues,
    );
    for (const [roleIndex, role] of (related.roles ?? []).entries()) {
      if (!knownRoles.has(role)) {
        issues.push({
          path: `${relatedPath}.roles[${roleIndex}]`,
          code: 'unknown_related_list_role',
          message: `关联列表角色「${role}」未在应用定义中声明`,
        });
      }
    }
    const childModel = modelsByKey.get(related.model);
    if (!childModel) {
      issues.push({
        path: `${relatedPath}.model`,
        code: 'unknown_related_list_model',
        message: `关联列表引用的子模型「${related.model}」不存在`,
      });
    }
    if (childModel) {
      const relationField = childModel.fields.find((field) => field.key === related.relationField);
      if (!relationField) {
        issues.push({
          path: `${relatedPath}.relationField`,
          code: 'unknown_related_list_field',
          message: `子模型「${childModel.label}」不存在字段「${related.relationField}」`,
        });
      } else if (relationField.type !== 'relation') {
        issues.push({
          path: `${relatedPath}.relationField`,
          code: 'related_list_field_not_relation',
          message: `字段「${relationField.label}」不是关联字段`,
        });
      } else if (relationField.targetModel !== pageModelKey) {
        issues.push({
          path: `${relatedPath}.relationField`,
          code: 'related_list_field_direction_mismatch',
          message: `关联字段「${relationField.label}」必须指向当前页面模型「${pageModelKey}」`,
        });
      }
      if (!childModel.views.some((view) => view.key === related.viewKey)) {
        issues.push({
          path: `${relatedPath}.viewKey`,
          code: 'unknown_related_list_view',
          message: `子模型「${childModel.label}」不存在视图「${related.viewKey}」`,
        });
      }
    }
    if (related.createFormKey) {
      const form = formsByKey.get(related.createFormKey);
      if (!form) {
        issues.push({
          path: `${relatedPath}.createFormKey`,
          code: 'unknown_related_list_create_form',
          message: `关联列表引用的新增表单「${related.createFormKey}」不存在`,
        });
      } else if (form.model !== related.model) {
        issues.push({
          path: `${relatedPath}.createFormKey`,
          code: 'related_list_create_form_model_mismatch',
          message: `新增表单「${form.key}」不属于关联子模型「${related.model}」`,
        });
      } else if (form.operation !== 'create') {
        issues.push({
          path: `${relatedPath}.createFormKey`,
          code: 'related_list_create_form_type_mismatch',
          message: `关联列表只能绑定新增表单，「${form.key}」不是新增表单`,
        });
      }
    }
    if (related.detailPageKey) {
      const detailPage = pagesByKey.get(related.detailPageKey);
      if (!detailPage) {
        issues.push({
          path: `${relatedPath}.detailPageKey`,
          code: 'unknown_related_list_detail_page',
          message: `关联列表引用的详情页「${related.detailPageKey}」不存在`,
        });
      } else if (detailPage.component !== 'detail') {
        issues.push({
          path: `${relatedPath}.detailPageKey`,
          code: 'related_list_detail_page_component_mismatch',
          message: `关联列表跳转目标「${detailPage.key}」不是详情页`,
        });
      } else if (detailPage.model !== related.model) {
        issues.push({
          path: `${relatedPath}.detailPageKey`,
          code: 'related_list_detail_page_model_mismatch',
          message: `详情页「${detailPage.key}」与关联子模型「${related.model}」不一致`,
        });
      }
    }
    if (related.createSuccess) {
      if (!related.createFormKey) {
        issues.push({
          path: `${relatedPath}.createSuccess`,
          code: 'related_list_create_success_without_form',
          message: '只有配置新增表单后才可以配置创建成功后的行为',
        });
      } else if (related.createSuccess === 'detail' && !related.detailPageKey) {
        issues.push({
          path: `${relatedPath}.detailPageKey`,
          code: 'related_list_detail_page_required',
          message: '创建成功后进入详情必须配置子记录详情页',
        });
      }
    }
  }
}
