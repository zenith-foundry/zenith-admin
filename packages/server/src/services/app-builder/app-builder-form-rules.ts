/**
 * 按已发布定义校验表单提交的纯规则层。
 *
 * 负责页面 / 表单角色限制、页面-表单引用、记录引用、额外字段、隐藏/只读字段与
 * 表单级必填 / 默认值；模型数据约束与字段数据权限仍由运行时写入路径校验。
 */
import { HTTPException } from 'hono/http-exception';
import type {
  AppBuilderAction,
  AppBuilderDefinition,
  AppBuilderDynamicValue,
  AppBuilderForm,
  AppBuilderModel,
  AppBuilderPage,
  AppBuilderRecordValues,
} from '@zenith/shared/app-builder';
import { roleAllowedForAppBuilder } from './app-builder-runtime-view';

export interface ResolvedAppBuilderForm {
  readonly form: AppBuilderForm;
  readonly page: AppBuilderPage;
  readonly model: AppBuilderModel;
  readonly action?: AppBuilderAction;
}

export interface AppBuilderFormSubmissionPlan extends ResolvedAppBuilderForm {
  readonly values: AppBuilderRecordValues;
  readonly recordId?: number;
  readonly expectedRevision?: number;
}

export function resolveAppBuilderFormForActor(
  definition: AppBuilderDefinition,
  formKey: string,
  pageKey: string,
  actorRoles: readonly string[],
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
  const exposesForm =
    page.model === form.model &&
    (page.formKey === formKey ||
      page.createFormKey === formKey ||
      page.editFormKey === formKey ||
      (page.actionFormKeys ?? []).includes(formKey));
  if (!exposesForm) {
    throw new HTTPException(400, { message: `页面「${page.label}」未配置表单「${form.key}」` });
  }
  const model = definition.models.find((item) => item.key === form.model);
  if (!model) throw new HTTPException(404, { message: `表单所属模型「${form.model}」不存在` });
  if (form.operation === 'action') {
    const action = model.actions.find((item) => item.key === form.actionKey);
    if (!action) throw new HTTPException(400, { message: `表单绑定的动作「${form.actionKey ?? ''}」不存在` });
    return { form, page, model, action };
  }
  return { form, page, model };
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

export function planAppBuilderFormSubmission(input: {
  definition: AppBuilderDefinition;
  formKey: string;
  pageKey: string;
  actorRoles: readonly string[];
  values: AppBuilderRecordValues;
  recordId?: number;
  expectedRevision?: number;
}): AppBuilderFormSubmissionPlan {
  const resolved = resolveAppBuilderFormForActor(input.definition, input.formKey, input.pageKey, input.actorRoles);
  const { form, model, action } = resolved;
  const fieldByKey = new Map(form.fields.map((field) => [field.key, field]));
  const submitted: Record<string, AppBuilderDynamicValue> = {};
  for (const [key, value] of Object.entries(input.values)) {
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
    assertRequiredFields(form, values, 'create');
    return { ...resolved, values };
  }

  if (input.recordId === undefined || input.recordId <= 0) {
    throw new HTTPException(400, { message: '编辑或业务动作表单必须提供记录引用' });
  }
  if (input.expectedRevision === undefined || input.expectedRevision <= 0) {
    throw new HTTPException(400, { message: '编辑或业务动作表单必须提供记录修订号' });
  }
  if (form.operation === 'edit') {
    assertRequiredFields(form, submitted, 'edit');
    return { ...resolved, values: submitted, recordId: input.recordId, expectedRevision: input.expectedRevision };
  }
  if (action?.kind === 'archive') {
    if (Object.keys(submitted).length > 0) {
      throw new HTTPException(400, { message: `归档动作「${action.label}」不接受字段值` });
    }
    return { ...resolved, values: {}, recordId: input.recordId, expectedRevision: input.expectedRevision };
  }
  assertRequiredFields(form, submitted, 'action');
  if (!model.actions.some((item) => item.key === action?.key)) {
    throw new HTTPException(400, { message: '业务动作表单绑定的动作不存在' });
  }
  return { ...resolved, values: submitted, recordId: input.recordId, expectedRevision: input.expectedRevision };
}
