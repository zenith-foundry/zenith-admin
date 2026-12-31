/**
 * 按已发布定义校验表单提交的纯规则层。
 *
 * 负责页面 / 表单角色限制、页面-表单引用、关联上下文 / 页面参数绑定、记录引用、额外字段、
 * 隐藏/只读字段与表单级必填 / 默认值；模型数据约束与字段数据权限仍由运行时写入路径校验。
 * 阶段三动作上下文接入点：新的上下文类型在 `resolveSubmissionBinding` 中解析为
 * `contextRecordChecks` 与注入字段，不绕过本层校验。
 */
import { HTTPException } from 'hono/http-exception';
import type {
  AppBuilderAction,
  AppBuilderDefinition,
  AppBuilderDynamicValue,
  AppBuilderForm,
  AppBuilderFormContext,
  AppBuilderModel,
  AppBuilderPage,
  AppBuilderPageParam,
  AppBuilderRecordValues,
  AppBuilderRelatedList,
} from '@zenith/shared/app-builder';
import {
  hasAppBuilderActionValue,
  parseAppBuilderActionInputValue,
  parseAppBuilderParamValue,
} from '@zenith/shared/app-builder';
import { roleAllowedForAppBuilder } from './app-builder-runtime-view';

export interface ResolvedAppBuilderForm {
  readonly form: AppBuilderForm;
  readonly page: AppBuilderPage;
  readonly model: AppBuilderModel;
  readonly action?: AppBuilderAction;
}

export interface AppBuilderContextRecordCheck {
  readonly kind: 'related_parent' | 'page_param';
  readonly modelKey: string;
  readonly recordId: number;
  readonly label: string;
}

export interface AppBuilderFormSubmissionPlan extends ResolvedAppBuilderForm {
  readonly values: AppBuilderRecordValues;
  readonly recordId?: number;
  readonly expectedRevision?: number;
  readonly contextRecordChecks: readonly AppBuilderContextRecordCheck[];
}

export function resolveAppBuilderFormForActor(
  definition: AppBuilderDefinition,
  formKey: string,
  pageKey: string,
  actorRoles: readonly string[],
  context?: AppBuilderFormContext,
): ResolvedAppBuilderForm {
  const form = definition.forms.find((item) => item.key === formKey);
  if (!form) throw new HTTPException(404, { message: `表单「${formKey}」不存在或未发布` });
  if (!roleAllowedForAppBuilder(form.roles, actorRoles)) {
    throw new HTTPException(403, { message: `当前角色无权使用表单「${form.label}」` });
  }
  const page = definition.pages.find((item) => item.key === pageKey);
  if (!page) throw new HTTPException(404, { message: `页面「${pageKey}」不存在或未发布` });
  if (!roleAllowedForAppBuilder(page.roles, actorRoles)) {
    throw new HTTPException(403, { message: `当前角色无权访问页面「${page.label}」` });
  }
  const model = definition.models.find((item) => item.key === form.model);
  if (!model) throw new HTTPException(404, { message: `表单所属模型「${form.model}」不存在` });

  if (context?.kind === 'related_parent') {
    if (form.operation !== 'create') {
      throw new HTTPException(400, { message: '关联列表上下文只支持新增表单' });
    }
    if (page.component !== 'detail') {
      throw new HTTPException(400, { message: `页面「${page.label}」不是标准详情页，无法发起关联新增` });
    }
    const related = (page.relatedLists ?? []).find((item) => item.key === context.relatedListKey);
    if (!related) {
      throw new HTTPException(400, { message: `详情页「${page.label}」未配置关联列表「${context.relatedListKey}」` });
    }
    if (!roleAllowedForAppBuilder(related.roles, actorRoles)) {
      throw new HTTPException(403, { message: `当前角色无权使用关联列表「${related.label}」` });
    }
    if (related.model !== form.model) {
      throw new HTTPException(400, { message: `关联列表「${related.label}」与表单模型不一致` });
    }
    if (related.createFormKey !== formKey) {
      throw new HTTPException(400, { message: `关联列表「${related.label}」未配置该新增表单` });
    }
    assertRelatedRelationField(definition, page, model, related);
    return { form, page, model };
  }

  if (context?.kind === 'page_params') {
    if (form.operation !== 'create') {
      throw new HTTPException(400, { message: '页面参数绑定只支持新增表单' });
    }
    if (page.component !== 'form' || page.formKey !== formKey) {
      throw new HTTPException(400, { message: `页面「${page.label}」未配置该表单页` });
    }
    if (!(page.paramBindings ?? []).length) {
      throw new HTTPException(400, { message: `页面「${page.label}」未配置参数绑定` });
    }
    return { form, page, model };
  }

  const exposesForm =
    page.model === form.model &&
    (page.formKey === formKey ||
      page.createFormKey === formKey ||
      page.editFormKey === formKey ||
      (page.actionFormKeys ?? []).includes(formKey));
  if (!exposesForm) {
    throw new HTTPException(400, { message: `页面「${page.label}」未配置表单「${form.key}」` });
  }
  if (form.operation === 'action') {
    const action = model.actions.find((item) => item.key === form.actionKey);
    if (!action) throw new HTTPException(400, { message: `表单绑定的动作「${form.actionKey ?? ''}」不存在` });
    return { form, page, model, action };
  }
  return { form, page, model };
}

function assertRelatedRelationField(
  definition: AppBuilderDefinition,
  parentPage: AppBuilderPage,
  childModel: AppBuilderModel,
  related: AppBuilderRelatedList,
): void {
  const parentModelKey = parentPage.model ?? '';
  const parentModel = definition.models.find((item) => item.key === parentModelKey);
  if (!parentModel) throw new HTTPException(404, { message: `页面所属模型「${parentModelKey}」不存在` });
  const field = childModel.fields.find((item) => item.key === related.relationField);
  if (!field || field.type !== 'relation' || field.targetModel !== parentModelKey) {
    throw new HTTPException(400, {
      message: `关联列表字段「${related.relationField}」未指向父模型「${parentModel.label}」`,
    });
  }
  if (!childModel.views.some((view) => view.key === related.viewKey)) {
    throw new HTTPException(400, { message: `关联列表视图「${related.viewKey}」不存在` });
  }
}

function hasValue(value: AppBuilderDynamicValue | undefined): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string' && value.trim() === '') return false;
  return true;
}

function assertRequiredFields(
  form: AppBuilderForm,
  values: Record<string, AppBuilderDynamicValue>,
  operation: AppBuilderForm['operation'],
): void {
  for (const field of form.fields) {
    if (field.hidden || !field.required) continue;
    if (operation !== 'create' && field.readOnly) continue;
    if (!hasValue(values[field.key])) {
      throw new HTTPException(400, { message: `请填写「${field.label}」` });
    }
  }
}

interface SubmissionBinding {
  readonly boundFields: ReadonlyMap<string, string>;
  readonly injected: Readonly<Record<string, AppBuilderDynamicValue>>;
  readonly contextRecordChecks: readonly AppBuilderContextRecordCheck[];
}

function resolveSubmissionBinding(input: {
  definition: AppBuilderDefinition;
  page: AppBuilderPage;
  form: AppBuilderForm;
  model: AppBuilderModel;
  context: AppBuilderFormContext | undefined;
}): SubmissionBinding {
  const { definition, page, form, model, context } = input;
  if (!context) {
    return { boundFields: new Map(), injected: {}, contextRecordChecks: [] };
  }
  if (form.operation !== 'create') {
    throw new HTTPException(400, { message: '上下文绑定只支持新增表单' });
  }
  if (context.kind === 'related_parent') {
    const related = (page.relatedLists ?? []).find((item) => item.key === context.relatedListKey);
    if (!related || related.createFormKey !== form.key) {
      throw new HTTPException(400, { message: `关联列表「${context.relatedListKey}」未配置该新增表单` });
    }
    assertRelatedRelationField(definition, page, model, related);
    const field = model.fields.find((item) => item.key === related.relationField)!;
    return {
      boundFields: new Map([[field.key, `父记录「${page.label}」`]]),
      injected: { [field.key]: context.parentRecordId },
      contextRecordChecks: [
        {
          kind: 'related_parent',
          modelKey: page.model ?? model.key,
          recordId: context.parentRecordId,
          label: `父记录「${page.label}」`,
        },
      ],
    };
  }

  const declaredParams = new Map<string, AppBuilderPageParam>((page.params ?? []).map((param) => [param.key, param]));
  const bindings = page.paramBindings ?? [];
  const boundByParam = new Map(bindings.map((binding) => [binding.param, binding.field]));
  for (const key of Object.keys(context.params)) {
    if (!declaredParams.has(key) || !boundByParam.has(key)) {
      throw new HTTPException(400, { message: `页面未声明绑定参数「${key}」` });
    }
  }
  const boundFields = new Map<string, string>();
  const injected: Record<string, AppBuilderDynamicValue> = {};
  const contextRecordChecks: AppBuilderContextRecordCheck[] = [];
  for (const binding of bindings) {
    const param = declaredParams.get(binding.param);
    if (!param) throw new HTTPException(400, { message: `绑定参数「${binding.param}」未声明` });
    const field = model.fields.find((item) => item.key === binding.field);
    if (!field) throw new HTTPException(400, { message: `绑定字段「${binding.field}」不存在` });
    const raw = context.params[param.key];
    let value: AppBuilderDynamicValue | undefined;
    if (raw === undefined) {
      if (param.required) {
        throw new HTTPException(400, { message: `缺少必填页面参数「${param.label}」` });
      }
      if (param.defaultValue !== undefined) value = param.defaultValue;
      else continue;
    } else {
      const parsed = parseAppBuilderParamValue(param, raw);
      if (parsed === undefined) {
        throw new HTTPException(400, { message: `页面参数「${param.label}」格式不正确` });
      }
      value = parsed;
    }
    boundFields.set(field.key, `页面参数「${param.label}」`);
    injected[field.key] = value;
    if (param.type === 'record' && typeof value === 'number' && param.model) {
      contextRecordChecks.push({
        kind: 'page_param',
        modelKey: param.model,
        recordId: value,
        label: `页面参数「${param.label}」关联记录`,
      });
    }
  }
  return { boundFields, injected, contextRecordChecks };
}

export function planAppBuilderFormSubmission(input: {
  definition: AppBuilderDefinition;
  formKey: string;
  pageKey: string;
  actorRoles: readonly string[];
  values: AppBuilderRecordValues;
  recordId?: number;
  expectedRevision?: number;
  context?: AppBuilderFormContext;
}): AppBuilderFormSubmissionPlan {
  const resolved = resolveAppBuilderFormForActor(
    input.definition,
    input.formKey,
    input.pageKey,
    input.actorRoles,
    input.context,
  );
  const { form, model, action } = resolved;
  if (input.context && form.operation !== 'create') {
    throw new HTTPException(400, { message: '上下文绑定只支持新增表单' });
  }
  if (!input.context && resolved.page.component === 'form' && (resolved.page.paramBindings ?? []).length > 0) {
    throw new HTTPException(400, { message: `页面「${resolved.page.label}」的参数绑定表单必须提供上下文` });
  }
  const binding = resolveSubmissionBinding({
    definition: input.definition,
    page: resolved.page,
    form,
    model,
    context: input.context,
  });
  const fieldByKey = new Map(form.fields.map((field) => [field.key, field]));
  const submitted: Record<string, AppBuilderDynamicValue> = {};
  for (const [key, value] of Object.entries(input.values)) {
    if (binding.boundFields.has(key)) {
      throw new HTTPException(400, {
        message: `字段「${fieldByKey.get(key)?.label ?? key}」由${binding.boundFields.get(key)}自动绑定，不能提交`,
      });
    }
    const formField = fieldByKey.get(key);
    if (!formField) {
      throw new HTTPException(400, { message: `表单不包含字段「${key}」` });
    }
    if (formField.hidden) throw new HTTPException(400, { message: `字段「${formField.label}」已隐藏，不能提交` });
    if (formField.readOnly) {
      throw new HTTPException(400, { message: `字段「${formField.label}」为只读，不能提交` });
    }
    submitted[key] = value;
  }

  if (form.operation === 'create') {
    if (input.recordId !== undefined || input.expectedRevision !== undefined) {
      throw new HTTPException(400, { message: '新增表单不接受记录引用或修订号' });
    }
    const values: Record<string, AppBuilderDynamicValue> = { ...submitted };
    for (const field of form.fields) {
      if (values[field.key] === undefined && field.defaultValue !== undefined) {
        values[field.key] = field.defaultValue;
      }
    }
    for (const [key, value] of Object.entries(binding.injected)) {
      values[key] = value;
    }
    assertRequiredFields(form, values, 'create');
    return { ...resolved, values, contextRecordChecks: binding.contextRecordChecks };
  }

  if (input.recordId === undefined || input.recordId <= 0) {
    throw new HTTPException(400, { message: '编辑或业务动作表单必须提供记录引用' });
  }
  if (input.expectedRevision === undefined || input.expectedRevision <= 0) {
    throw new HTTPException(400, { message: '编辑或业务动作表单必须提供记录修订号' });
  }
  if (form.operation === 'edit') {
    assertRequiredFields(form, submitted, 'edit');
    return {
      ...resolved,
      values: submitted,
      recordId: input.recordId,
      expectedRevision: input.expectedRevision,
      contextRecordChecks: [],
    };
  }
  if (!action || !model.actions.some((item) => item.key === action.key)) {
    throw new HTTPException(400, { message: '业务动作表单绑定的动作不存在' });
  }
  const actionInputs = action.inputs;
  const declaredInputs = new Map(actionInputs.map((input) => [input.key, input]));
  for (const key of Object.keys(submitted)) {
    if (!declaredInputs.has(key)) {
      throw new HTTPException(400, { message: `动作不包含输入「${key}」` });
    }
  }
  const formFields = new Map(form.fields.map((field) => [field.key, field]));
  const normalizedInputs: Record<string, AppBuilderDynamicValue> = {};
  for (const input of actionInputs) {
    const formField = formFields.get(input.key);
    let raw: AppBuilderDynamicValue | undefined = Object.hasOwn(submitted, input.key)
      ? submitted[input.key]
      : undefined;
    if (raw === undefined) {
      if (formField?.defaultValue !== undefined) raw = formField.defaultValue;
      else if (input.defaultValue !== undefined) raw = input.defaultValue;
    }
    const parsed = parseAppBuilderActionInputValue(input, raw);
    if (!parsed.ok) throw new HTTPException(400, { message: parsed.message });
    if (input.required && !hasAppBuilderActionValue(parsed.value)) {
      throw new HTTPException(400, { message: `请填写「${input.label}」` });
    }
    normalizedInputs[input.key] = parsed.value;
  }
  for (const field of form.fields) {
    if (field.hidden || !field.required || field.readOnly) continue;
    if (!hasAppBuilderActionValue(normalizedInputs[field.key])) {
      throw new HTTPException(400, { message: `请填写「${field.label}」` });
    }
  }
  return {
    ...resolved,
    values: normalizedInputs,
    recordId: input.recordId,
    expectedRevision: input.expectedRevision,
    contextRecordChecks: [],
  };
}
