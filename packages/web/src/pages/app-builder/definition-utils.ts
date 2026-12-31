import { createLabelOptionsFromMap, enumValueOf } from '@zenith/shared/core';
import { mapActionFieldReferences } from './action-utils';
import {
  removeWorkbenchFieldReference,
  removeWorkbenchModelReference,
  renameWorkbenchFieldReference,
  renameWorkbenchModelReference,
} from './workbench-widget-utils';
import {
  APP_BUILDER_CHANGE_STATUSES,
  APP_BUILDER_FIELD_TYPES,
  APP_BUILDER_FORM_OPERATIONS,
  APP_BUILDER_PAGE_COMPONENTS,
  APP_BUILDER_POLICY_OPERATIONS,
  APP_BUILDER_POLICY_SCOPES,
  APP_BUILDER_VIEW_SORT_DIRECTIONS,
  compileAppBuilderDefinition,
  createEmptyAppBuilderDefinition,
  type AppBuilderAction,
  type AppBuilderChangeStatus,
  type AppBuilderDefinition,
  type AppBuilderDefinitionIssue,
  type AppBuilderField,
  type AppBuilderFieldType,
  type AppBuilderForm,
  type AppBuilderFormField,
  type AppBuilderFormOperation,
  type AppBuilderModel,
  type AppBuilderNavigation,
  type AppBuilderPage,
  type AppBuilderPageComponent,
  type AppBuilderPolicy,
  type AppBuilderPolicyOperation,
  type AppBuilderPolicyScope,
  type AppBuilderView,
  type AppBuilderViewSortDirection,
} from '@zenith/shared/app-builder';

export type AppBuilderValidationIssue = AppBuilderDefinitionIssue;

export const FIELD_TYPE_LABELS: Record<AppBuilderFieldType, string> = {
  text: '文本',
  integer: '整数',
  decimal: '小数',
  boolean: '布尔',
  date: '日期',
  enum: '枚举',
  relation: '关联',
};

export const FIELD_TYPE_OPTIONS = createLabelOptionsFromMap(FIELD_TYPE_LABELS);

export const POLICY_SCOPE_LABELS: Record<AppBuilderPolicyScope, string> = {
  all: '全部数据',
  own: '仅本人',
  department: '本部门',
};

export const POLICY_SCOPE_OPTIONS = createLabelOptionsFromMap(POLICY_SCOPE_LABELS);

export const POLICY_OPERATION_LABELS: Record<AppBuilderPolicyOperation, string> = {
  read: '查看',
  create: '新增',
  update: '编辑',
  archive: '归档',
  export: '导出',
  approve: '审批',
};

export const POLICY_OPERATION_OPTIONS = createLabelOptionsFromMap(POLICY_OPERATION_LABELS);

export const SORT_DIRECTION_LABELS: Record<AppBuilderViewSortDirection, string> = {
  asc: '升序',
  desc: '降序',
};

export const SORT_DIRECTION_OPTIONS = createLabelOptionsFromMap(SORT_DIRECTION_LABELS);

export const CHANGE_STATUS_LABELS: Record<AppBuilderChangeStatus, string> = {
  pending: '待审批',
  applied: '已通过',
  rejected: '已驳回',
  cancelled: '已取消',
  conflict: '已冲突',
};

export const CHANGE_STATUS_OPTIONS = createLabelOptionsFromMap(CHANGE_STATUS_LABELS);

export const RELEASE_KIND_LABELS = {
  config: '配置发布',
  structure: '结构发布',
} as const;

export const FORM_OPERATION_LABELS: Record<AppBuilderFormOperation, string> = {
  create: '新增记录',
  edit: '编辑记录',
  action: '业务动作',
};

export const FORM_OPERATION_OPTIONS = createLabelOptionsFromMap(FORM_OPERATION_LABELS);

export const PAGE_COMPONENT_LABELS: Record<AppBuilderPageComponent, string> = {
  list: '列表页',
  detail: '详情页',
  form: '表单页',
  workbench: '工作台',
};

export const PAGE_COMPONENT_OPTIONS = createLabelOptionsFromMap(PAGE_COMPONENT_LABELS);

export const ALL_POLICY_OPERATIONS = APP_BUILDER_POLICY_OPERATIONS;
export const FIELD_TYPES = APP_BUILDER_FIELD_TYPES;
export const POLICY_SCOPES = APP_BUILDER_POLICY_SCOPES;
export const CHANGE_STATUSES = APP_BUILDER_CHANGE_STATUSES;
export const SORT_DIRECTIONS = APP_BUILDER_VIEW_SORT_DIRECTIONS;
export const FORM_OPERATIONS = APP_BUILDER_FORM_OPERATIONS;
export const PAGE_COMPONENTS = APP_BUILDER_PAGE_COMPONENTS;

export function fieldTypeLabel(type: string): string {
  return enumValueOf(APP_BUILDER_FIELD_TYPES, type) ? FIELD_TYPE_LABELS[type as AppBuilderFieldType] : type;
}

export function policyOperationLabel(operation: string): string {
  return enumValueOf(APP_BUILDER_POLICY_OPERATIONS, operation)
    ? POLICY_OPERATION_LABELS[operation as AppBuilderPolicyOperation]
    : operation;
}

export function createEmptyDefinition(): AppBuilderDefinition {
  return createEmptyAppBuilderDefinition();
}

export function cloneDefinition(definition: AppBuilderDefinition): AppBuilderDefinition {
  return structuredClone(definition);
}

export function nextUniqueKey(base: string, existing: Iterable<string>): string {
  const used = new Set(existing);
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}_${index}`)) index += 1;
  return `${base}_${index}`;
}

export function nextModelKey(definition: AppBuilderDefinition): string {
  return nextUniqueKey(
    `model_${definition.models.length + 1}`,
    definition.models.map((model) => model.key),
  );
}

export function nextFieldKey(model: AppBuilderModel): string {
  return nextUniqueKey(
    `field_${model.fields.length + 1}`,
    model.fields.map((field) => field.key),
  );
}

export function nextViewKey(model: AppBuilderModel): string {
  return nextUniqueKey(
    `view_${model.views.length + 1}`,
    model.views.map((view) => view.key),
  );
}

export function nextActionKey(model: AppBuilderModel): string {
  return nextUniqueKey(
    `action_${model.actions.length + 1}`,
    model.actions.map((action) => action.key),
  );
}

export function createStarterModel(definition: AppBuilderDefinition): AppBuilderModel {
  const key = nextModelKey(definition);
  return {
    key,
    label: `业务模型 ${definition.models.length + 1}`,
    fields: [
      {
        key: 'name',
        label: '名称',
        type: 'text',
        required: true,
        indexed: true,
      },
    ],
    views: [
      {
        key: 'all',
        label: '全部记录',
        columns: ['name'],
        filters: ['name'],
      },
    ],
    policies: [
      {
        role: 'super_admin',
        scope: 'all',
        operations: [...ALL_POLICY_OPERATIONS],
        readFields: ['name'],
        writeFields: ['name'],
      },
    ],
    actions: [],
  };
}

export function nextFormKey(definition: AppBuilderDefinition): string {
  return nextUniqueKey(
    `form_${definition.forms.length + 1}`,
    definition.forms.map((form) => form.key),
  );
}

export function nextPageKey(definition: AppBuilderDefinition): string {
  return nextUniqueKey(
    `page_${definition.pages.length + 1}`,
    definition.pages.map((page) => page.key),
  );
}

export function nextNavigationKey(definition: AppBuilderDefinition): string {
  return nextUniqueKey(
    `menu_${definition.navigation.length + 1}`,
    definition.navigation.map((item) => item.key),
  );
}

export function createStarterFormField(field: AppBuilderField, order: number): AppBuilderFormField {
  return {
    key: field.key,
    label: field.label || field.key,
    order,
    hidden: false,
    readOnly: false,
    required: Boolean(field.required),
  };
}

export function createStarterForm(definition: AppBuilderDefinition, modelKey?: string): AppBuilderForm {
  const model = definition.models.find((item) => item.key === modelKey) ?? definition.models[0];
  return {
    key: nextFormKey(definition),
    label: `表单 ${definition.forms.length + 1}`,
    model: model?.key ?? '',
    operation: 'create',
    fields: model ? model.fields.map((field, index) => createStarterFormField(field, index + 1)) : [],
  };
}

export function createStarterPage(definition: AppBuilderDefinition): AppBuilderPage {
  const model = definition.models[0];
  const key = nextPageKey(definition);
  return {
    key,
    label: `页面 ${definition.pages.length + 1}`,
    component: 'list',
    model: model?.key ?? '',
    viewKey: model?.views[0]?.key,
  };
}

export function createStarterNavigation(definition: AppBuilderDefinition): AppBuilderNavigation {
  return {
    key: nextNavigationKey(definition),
    label: `菜单 ${definition.navigation.length + 1}`,
    pageKey: definition.pages[0]?.key ?? '',
  };
}

export function createStarterDefinition(): AppBuilderDefinition {
  const definition = createEmptyDefinition();
  const model = createStarterModel(definition);
  definition.models = [model];
  const form = createStarterForm(definition, model.key);
  definition.forms = [form];
  const page = createStarterPage(definition);
  page.createFormKey = form.key;
  definition.pages = [page];
  definition.home = { defaultPageKey: page.key, roleEntries: [] };
  return definition;
}

export function removeModel(definition: AppBuilderDefinition, modelIndex: number): AppBuilderDefinition {
  const removed = definition.models[modelIndex];
  if (!removed) return definition;
  const remainingModels = definition.models.filter((_, index) => index !== modelIndex);
  const removedFormKeys = new Set(
    definition.forms.filter((form) => form.model === removed.key).map((form) => form.key),
  );
  const remainingForms = definition.forms.filter((form) => form.model !== removed.key);
  const removedPageKeys = new Set(
    definition.pages.filter((page) => page.model === removed.key).map((page) => page.key),
  );
  const remainingPages = definition.pages
    .filter((page) => page.model !== removed.key)
    .map((page) => {
      const next = { ...page };
      if (page.createFormKey && removedFormKeys.has(page.createFormKey)) next.createFormKey = undefined;
      if (page.editFormKey && removedFormKeys.has(page.editFormKey)) next.editFormKey = undefined;
      if (page.formKey && removedFormKeys.has(page.formKey)) next.formKey = undefined;
      if (page.actionFormKeys) {
        const nextActionForms = page.actionFormKeys.filter((key) => !removedFormKeys.has(key));
        next.actionFormKeys = nextActionForms.length ? nextActionForms : undefined;
      }
      if (page.detailPageKey && removedPageKeys.has(page.detailPageKey)) next.detailPageKey = undefined;
      if (page.relatedLists) {
        const relatedLists = page.relatedLists
          .filter((related) => related.model !== removed.key)
          .map((related) => {
            if (!removedPageKeys.has(related.detailPageKey ?? '')) return related;
            const { detailPageKey: _removedPage, createSuccess: _success, ...rest } = related;
            return rest;
          });
        if (relatedLists.length) next.relatedLists = relatedLists;
        else delete next.relatedLists;
      }
      const workbench = removeWorkbenchModelReference(page, removed.key);
      if (workbench) next.workbench = workbench;
      return next;
    });
  const pageKeys = new Set(remainingPages.map((page) => page.key));
  const navigation = definition.navigation.filter((item) => pageKeys.has(item.pageKey));
  const roleEntries = definition.home.roleEntries.filter((entry) => pageKeys.has(entry.pageKey));
  return {
    ...definition,
    models: remainingModels,
    forms: remainingForms,
    pages: remainingPages,
    navigation,
    home: {
      defaultPageKey: pageKeys.has(definition.home.defaultPageKey)
        ? definition.home.defaultPageKey
        : (remainingPages[0]?.key ?? 'home'),
      roleEntries,
    },
  };
}

export function removeForm(definition: AppBuilderDefinition, formIndex: number): AppBuilderDefinition {
  const removed = definition.forms[formIndex];
  if (!removed) return definition;
  const forms = definition.forms.filter((_, index) => index !== formIndex);
  const pages = definition.pages.map((page) => {
    const next = { ...page };
    if (page.createFormKey === removed.key) next.createFormKey = undefined;
    if (page.editFormKey === removed.key) next.editFormKey = undefined;
    if (page.formKey === removed.key) next.formKey = undefined;
    if (page.actionFormKeys?.includes(removed.key)) {
      const actionFormKeys = page.actionFormKeys.filter((key) => key !== removed.key);
      next.actionFormKeys = actionFormKeys.length ? actionFormKeys : undefined;
    }
    if (page.relatedLists) {
      const relatedLists = page.relatedLists.map((related) =>
        related.createFormKey === removed.key
          ? (() => {
              const { createFormKey: _form, createSuccess: _success, ...rest } = related;
              return rest;
            })()
          : related,
      );
      next.relatedLists = relatedLists;
    }
    return next;
  });
  return { ...definition, forms, pages };
}

export function removePage(definition: AppBuilderDefinition, pageIndex: number): AppBuilderDefinition {
  const removed = definition.pages[pageIndex];
  if (!removed) return definition;
  const pages = definition.pages
    .filter((_, index) => index !== pageIndex)
    .map((page) => {
      const next = page.detailPageKey === removed.key ? { ...page, detailPageKey: undefined } : { ...page };
      if (page.relatedLists) {
        next.relatedLists = page.relatedLists.map((related) => {
          if (related.detailPageKey !== removed.key) return related;
          const { detailPageKey: _detail, createSuccess: _success, ...rest } = related;
          return rest;
        });
      }
      return next;
    });
  const navigation = definition.navigation.filter((item) => item.pageKey !== removed.key);
  const roleEntries = definition.home.roleEntries.filter((entry) => entry.pageKey !== removed.key);
  return {
    ...definition,
    pages,
    navigation,
    home: {
      defaultPageKey:
        definition.home.defaultPageKey === removed.key ? (pages[0]?.key ?? 'home') : definition.home.defaultPageKey,
      roleEntries,
    },
  };
}

export function renamePageKey(
  definition: AppBuilderDefinition,
  pageIndex: number,
  nextKey: string,
): AppBuilderDefinition {
  const previousKey = definition.pages[pageIndex]?.key;
  if (previousKey === undefined || previousKey === nextKey) return definition;
  const replace = (key: string | undefined) => (key === previousKey ? nextKey : key);
  return {
    ...definition,
    pages: definition.pages.map((page, index) => ({
      ...page,
      key: index === pageIndex ? nextKey : page.key,
      detailPageKey: replace(page.detailPageKey),
      relatedLists: page.relatedLists?.map((related) => ({
        ...related,
        detailPageKey: replace(related.detailPageKey),
      })),
    })),
    navigation: definition.navigation.map((item) => ({ ...item, pageKey: replace(item.pageKey) ?? item.pageKey })),
    home: {
      defaultPageKey: replace(definition.home.defaultPageKey) ?? definition.home.defaultPageKey,
      roleEntries: definition.home.roleEntries.map((entry) => ({
        ...entry,
        pageKey: replace(entry.pageKey) ?? entry.pageKey,
      })),
    },
  };
}

export function createStarterField(model: AppBuilderModel): AppBuilderField {
  return {
    key: nextFieldKey(model),
    label: `字段 ${model.fields.length + 1}`,
    type: 'text',
  };
}

export function createStarterView(model: AppBuilderModel): AppBuilderView {
  return {
    key: nextViewKey(model),
    label: `视图 ${model.views.length + 1}`,
    columns: model.fields.slice(0, 3).map((field) => field.key),
    filters: [],
  };
}

export function createStarterPolicy(model: AppBuilderModel): AppBuilderPolicy {
  const allFields = model.fields.map((field) => field.key);
  return {
    role: nextUniqueKey(
      'user',
      model.policies.map((policy) => policy.role),
    ),
    scope: 'own',
    operations: ['read'],
    readFields: allFields,
    writeFields: [],
  };
}

export function createStarterAction(model: AppBuilderModel): AppBuilderAction {
  const firstField = model.fields[0];
  return {
    key: nextActionKey(model),
    label: `动作 ${model.actions.length + 1}`,
    mode: 'immediate',
    inputs: [],
    steps: [
      {
        key: 'update_main',
        kind: 'update',
        target: { kind: 'main' },
        values: firstField ? { [firstField.key]: { kind: 'literal', value: null } } : {},
      },
    ],
  };
}

export function withModel(
  definition: AppBuilderDefinition,
  modelIndex: number,
  updater: (model: AppBuilderModel) => AppBuilderModel,
): AppBuilderDefinition {
  return {
    ...definition,
    models: definition.models.map((model, index) => (index === modelIndex ? updater(model) : model)),
  };
}

export function renameModelKey(definition: AppBuilderDefinition, modelIndex: number, nextKey: string) {
  const previousKey = definition.models[modelIndex]?.key;
  if (previousKey === undefined || previousKey === nextKey) return definition;
  return {
    ...definition,
    models: definition.models.map((model, index) => ({
      ...model,
      key: index === modelIndex ? nextKey : model.key,
      fields: model.fields.map((field) =>
        field.targetModel === previousKey ? { ...field, targetModel: nextKey } : field,
      ),
      actions: model.actions.map((action) => ({
        ...action,
        inputs: action.inputs.map((input) => (input.model === previousKey ? { ...input, model: nextKey } : input)),
        steps: action.steps.map((step) =>
          step.kind === 'create' && step.model === previousKey ? { ...step, model: nextKey } : step,
        ),
      })),
    })),
    forms: definition.forms.map((form) => (form.model === previousKey ? { ...form, model: nextKey } : form)),
    pages: definition.pages.map((page) => ({
      ...page,
      ...(page.model === previousKey ? { model: nextKey } : {}),
      relatedLists: page.relatedLists?.map((related) => ({
        ...related,
        ...(related.model === previousKey ? { model: nextKey } : {}),
      })),
      ...(page.workbench ? { workbench: renameWorkbenchModelReference(page, previousKey, nextKey) } : {}),
    })),
  };
}

export function renameFormFieldReference(
  definition: AppBuilderDefinition,
  modelKey: string,
  previousKey: string,
  nextKey: string,
): AppBuilderDefinition {
  return {
    ...definition,
    forms: definition.forms.map((form) =>
      form.model !== modelKey
        ? form
        : {
            ...form,
            fields: form.fields.map((field) => (field.key === previousKey ? { ...field, key: nextKey } : field)),
          },
    ),
    pages: definition.pages.map((page) => ({
      ...page,
      paramBindings:
        page.model === modelKey
          ? page.paramBindings?.map((binding) =>
              binding.field === previousKey ? { ...binding, field: nextKey } : binding,
            )
          : page.paramBindings,
      relatedLists: page.relatedLists?.map((related) =>
        related.model === modelKey && related.relationField === previousKey
          ? { ...related, relationField: nextKey }
          : related,
      ),
      ...(page.workbench ? { workbench: renameWorkbenchFieldReference(page, modelKey, previousKey, nextKey) } : {}),
    })),
  };
}

export function removeFormFieldReference(
  definition: AppBuilderDefinition,
  modelKey: string,
  removedKey: string,
): AppBuilderDefinition {
  return {
    ...definition,
    forms: definition.forms.map((form) =>
      form.model !== modelKey ? form : { ...form, fields: form.fields.filter((field) => field.key !== removedKey) },
    ),
    pages: definition.pages.map((page) => {
      const paramBindings =
        page.model === modelKey
          ? page.paramBindings?.filter((binding) => binding.field !== removedKey)
          : page.paramBindings;
      const usedParams = new Set((paramBindings ?? []).map((binding) => binding.param));
      const params = page.model === modelKey ? page.params?.filter((param) => usedParams.has(param.key)) : page.params;
      const relatedLists = page.relatedLists?.filter(
        (related) => !(related.model === modelKey && related.relationField === removedKey),
      );
      const workbench = removeWorkbenchFieldReference(page, modelKey, removedKey);
      const {
        params: _params,
        paramBindings: _bindings,
        relatedLists: _related,
        workbench: _workbench,
        ...pageRest
      } = page;
      return {
        ...pageRest,
        ...(params?.length ? { params } : {}),
        ...(paramBindings?.length ? { paramBindings } : {}),
        ...(relatedLists?.length ? { relatedLists } : {}),
        ...(workbench ? { workbench } : {}),
      };
    }),
  };
}

export function updateModelField(
  model: AppBuilderModel,
  fieldIndex: number,
  patch: Partial<AppBuilderField>,
): AppBuilderModel {
  const previous = model.fields[fieldIndex];
  if (!previous) return model;
  const next = { ...previous, ...patch };
  if (next.type !== 'enum') {
    delete next.options;
  }
  if (next.type !== 'relation') {
    delete next.targetModel;
  }
  if (next.type === 'relation' && !next.targetModel) {
    next.targetModel = '';
  }
  const rename = (keys: string[]) => keys.map((key) => (key === previous.key ? next.key : key));
  const changedKey = previous.key !== next.key;
  return {
    ...model,
    fields: model.fields.map((field, index) => (index === fieldIndex ? next : field)),
    ...(changedKey && {
      views: model.views.map((view) => ({
        ...view,
        columns: rename(view.columns),
        filters: rename(view.filters),
        sort: view.sort?.field === previous.key ? { ...view.sort, field: next.key } : view.sort,
      })),
      policies: model.policies.map((policy) => ({
        ...policy,
        readFields: rename(policy.readFields),
        writeFields: rename(policy.writeFields),
      })),
      actions: model.actions.map((action) => mapActionFieldReferences(action, previous.key, next.key)),
    }),
  };
}

export function removeModelField(model: AppBuilderModel, fieldIndex: number): AppBuilderModel {
  const removed = model.fields[fieldIndex];
  if (!removed) return model;
  const keep = (keys: string[]) => keys.filter((key) => key !== removed.key);
  return {
    ...model,
    fields: model.fields.filter((_, index) => index !== fieldIndex),
    views: model.views.map((view) => ({
      ...view,
      columns: keep(view.columns),
      filters: keep(view.filters),
      sort: view.sort?.field === removed.key ? undefined : view.sort,
    })),
    policies: model.policies.map((policy) => ({
      ...policy,
      readFields: keep(policy.readFields),
      writeFields: keep(policy.writeFields),
    })),
    actions: model.actions.map((action) => mapActionFieldReferences(action, removed.key, undefined)),
  };
}

export function parseOptionsText(text: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of text.split(/[,，\n]/)) {
    const value = part.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

export function validateDefinitionLocal(definition: AppBuilderDefinition): AppBuilderValidationIssue[] {
  const compiled = compileAppBuilderDefinition(definition);
  return compiled.ok ? [] : [...compiled.issues];
}

export function relationFieldCount(definition: AppBuilderDefinition): number {
  return definition.models.reduce(
    (total, model) => total + model.fields.filter((field) => field.type === 'relation').length,
    0,
  );
}

export function definitionSummary(definition: AppBuilderDefinition) {
  return {
    models: definition.models.length,
    fields: definition.models.reduce((total, model) => total + model.fields.length, 0),
    relations: relationFieldCount(definition),
    views: definition.models.reduce((total, model) => total + model.views.length, 0),
    policies: definition.models.reduce((total, model) => total + model.policies.length, 0),
    actions: definition.models.reduce((total, model) => total + model.actions.length, 0),
    forms: definition.forms.length,
    pages: definition.pages.length,
    navigation: definition.navigation.length,
  };
}

export function operationsForModel(model: AppBuilderModel): Set<AppBuilderPolicyOperation> {
  if (model.policies.length === 0) return new Set(ALL_POLICY_OPERATIONS);
  return new Set(model.policies.flatMap((policy) => policy.operations));
}

export function writableFieldsForModel(
  model: AppBuilderModel,
  operation: 'create' | 'update' | 'archive' | 'approve',
): AppBuilderField[] {
  if (model.policies.length === 0) return model.fields;
  const keys = new Set(
    model.policies
      .filter((policy) => policy.operations.includes(operation as AppBuilderPolicyOperation))
      .flatMap((policy) => policy.writeFields),
  );
  if (keys.size === 0) return model.fields;
  return model.fields.filter((field) => keys.has(field.key));
}

export function readableFieldsForModel(model: AppBuilderModel): AppBuilderField[] {
  if (model.policies.length === 0) return model.fields;
  const keys = new Set(
    model.policies.filter((policy) => policy.operations.includes('read')).flatMap((policy) => policy.readFields),
  );
  if (keys.size === 0) return model.fields;
  return model.fields.filter((field) => keys.has(field.key));
}

export function fieldLabelOf(model: AppBuilderModel | undefined, fieldKey: string): string {
  return model?.fields.find((field) => field.key === fieldKey)?.label ?? fieldKey;
}

function scalarText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function formatDynamicValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? '是' : '否';
  return scalarText(value);
}

export function normalizeRecordFormValues(
  modelOrFields: AppBuilderModel | readonly AppBuilderField[],
  fieldKeys: string[],
  values: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  const fields = Array.isArray(modelOrFields) ? modelOrFields : (modelOrFields as AppBuilderModel).fields;
  const result: Record<string, string | number | boolean | null> = {};
  for (const key of fieldKeys) {
    const field = fields.find((item) => item.key === key);
    if (!field) continue;
    const raw = values[key];
    if (raw === undefined || raw === null || raw === '') {
      result[key] = null;
      continue;
    }
    if (field.type === 'integer') {
      const number = Number(raw);
      result[key] = Number.isFinite(number) ? Math.trunc(number) : null;
    } else if (field.type === 'boolean') {
      result[key] = raw === true || raw === 'true';
    } else if (field.type === 'decimal' || field.type === 'date') {
      result[key] = scalarText(raw).trim();
    } else if (field.type === 'relation') {
      const number = Number(raw);
      const text = scalarText(raw).trim();
      result[key] = Number.isFinite(number) && text !== '' ? number : text;
    } else {
      result[key] = scalarText(raw);
    }
  }
  return result;
}
