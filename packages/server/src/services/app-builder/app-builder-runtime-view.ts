/**
 * 已发布 / 草稿定义到运行时配置的授权裁剪（纯函数）。
 *
 * 页面、菜单、表单和角色首页入口按角色限制过滤；模型字段、视图列、动作仍按
 * 数据权限策略裁剪。两层授权互不替代：页面可见不代表可读写字段，数据策略可写
 * 也不代表页面 / 表单对该角色开放。
 */
import type {
  AppBuilderDefinition,
  AppBuilderForm,
  AppBuilderModel,
  AppBuilderNavigation,
  AppBuilderPage,
  AppBuilderRuntime,
} from '@zenith/shared/app-builder';
import type { AppBuilderCompiledManifest, AppBuilderCompiledModel } from '../../db/schema/app-builder';
import {
  matchingModelPolicies,
  resolveEffectiveReadFields,
  resolveEffectiveWriteFields,
  type AppBuilderActor,
} from './app-builder-authorization';

export interface AppBuilderRuntimeConfigInput {
  readonly appId: number;
  readonly appName: string;
  readonly version: number;
  readonly definition: AppBuilderDefinition;
  readonly manifest: AppBuilderCompiledManifest;
  readonly actor: Pick<AppBuilderActor, 'roles' | 'userId'>;
}

export function roleAllowedForAppBuilder(roles: readonly string[] | undefined, actorRoles: readonly string[]): boolean {
  if (!roles?.length) return true;
  return actorRoles.some((role) => roles.includes(role));
}

function filterRuntimeModel(
  model: AppBuilderModel,
  compiled: AppBuilderCompiledModel,
  actor: Pick<AppBuilderActor, 'roles' | 'userId'>,
  modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>,
): AppBuilderModel | null {
  const policies = matchingModelPolicies(compiled, actor);
  if (policies.length === 0) return null;
  const readFields = resolveEffectiveReadFields(compiled, actor, modelsByKey);
  const createFields = resolveEffectiveWriteFields(compiled, actor, 'create');
  const updateFields = resolveEffectiveWriteFields(compiled, actor, 'update');
  const writeFields = new Set([...createFields, ...updateFields]);
  const operations = new Set(policies.flatMap((policy) => policy.operations));
  return {
    ...model,
    fields: model.fields.filter((field) => readFields.has(field.key) || writeFields.has(field.key)),
    policies: policies.map((policy) => ({
      ...policy,
      readFields: policy.readFields.filter((field) => readFields.has(field)),
      writeFields: policy.writeFields.filter((field) => writeFields.has(field)),
    })),
    views: model.views.map(({ columns, filters, sort, ...view }) => ({
      ...view,
      columns: columns.filter((field) => readFields.has(field)),
      filters: filters.filter((field) => readFields.has(field)),
      ...(sort && readFields.has(sort.field) ? { sort } : {}),
    })),
    actions: model.actions.flatMap((action) => {
      if (!operations.has(action.kind)) return [];
      const fields = action.fields.filter((field) => updateFields.has(field));
      return action.kind === 'archive' || fields.length ? [{ ...action, fields }] : [];
    }),
  };
}

function filterRuntimeForm(
  form: AppBuilderForm,
  runtimeModel: AppBuilderModel | undefined,
  compiled: AppBuilderCompiledModel | undefined,
  actor: Pick<AppBuilderActor, 'roles' | 'userId'>,
  modelsByKey: ReadonlyMap<string, AppBuilderCompiledModel>,
): AppBuilderForm | null {
  if (!roleAllowedForAppBuilder(form.roles, actor.roles)) return null;
  if (!runtimeModel || !compiled) return null;
  const policies = matchingModelPolicies(compiled, actor);
  const operations = new Set(policies.flatMap((policy) => policy.operations));
  if (form.operation === 'create' && !operations.has('create')) return null;
  if (form.operation === 'edit' && !operations.has('update')) return null;
  const action =
    form.operation === 'action' ? runtimeModel.actions.find((item) => item.key === form.actionKey) : undefined;
  if (form.operation === 'action' && !action) return null;

  const readFields = resolveEffectiveReadFields(compiled, actor, modelsByKey);
  const createFields = resolveEffectiveWriteFields(compiled, actor, 'create');
  const updateFields = resolveEffectiveWriteFields(compiled, actor, 'update');
  const fields = form.fields
    .filter((formField) => {
      if (!runtimeModel.fields.some((field) => field.key === formField.key)) return false;
      if (form.operation === 'create') {
        return createFields.has(formField.key) || (formField.readOnly && readFields.has(formField.key));
      }
      if (form.operation === 'edit') {
        return updateFields.has(formField.key) || (formField.readOnly && readFields.has(formField.key));
      }
      if (!action || action.kind === 'archive') return false;
      return (
        action.fields.includes(formField.key) &&
        (updateFields.has(formField.key) || (formField.readOnly && readFields.has(formField.key)))
      );
    })
    .sort((left, right) => left.order - right.order);
  if (form.operation !== 'action' && fields.length === 0) return null;
  return { ...form, fields };
}

function filterRuntimeRelatedLists(
  page: AppBuilderPage,
  runtimeModels: ReadonlyMap<string, AppBuilderModel>,
  runtimeForms: ReadonlyMap<string, AppBuilderForm>,
  compiledByKey: ReadonlyMap<string, AppBuilderCompiledModel>,
  actor: Pick<AppBuilderActor, 'roles' | 'userId'>,
): AppBuilderPage['relatedLists'] {
  if (page.component !== 'detail' || !page.relatedLists?.length) return page.relatedLists;
  const result: NonNullable<AppBuilderPage['relatedLists']> = [];
  for (const related of page.relatedLists) {
    if (!roleAllowedForAppBuilder(related.roles, actor.roles)) continue;
    const childModel = runtimeModels.get(related.model);
    const compiled = compiledByKey.get(related.model);
    if (!childModel || !compiled) continue;
    if (!childModel.policies.some((policy) => policy.operations.includes('read'))) continue;
    if (!resolveEffectiveReadFields(compiled, actor, compiledByKey).has(related.relationField)) continue;
    if (!childModel.views.some((view) => view.key === related.viewKey)) continue;
    const createForm = related.createFormKey ? runtimeForms.get(related.createFormKey) : undefined;
    const createFields = resolveEffectiveWriteFields(compiled, actor, 'create');
    const canCreate = Boolean(
      createForm &&
      createForm.model === related.model &&
      createForm.operation === 'create' &&
      createFields.has(related.relationField),
    );
    if (!canCreate) {
      const rest = { ...related };
      delete rest.createFormKey;
      delete rest.createSuccess;
      result.push(rest);
      continue;
    }
    if (related.createSuccess === 'detail' && !related.detailPageKey) {
      const rest = { ...related };
      delete rest.createSuccess;
      result.push(rest);
      continue;
    }
    result.push(related);
  }
  return result.length ? result : undefined;
}

function filterRuntimePages(
  pages: readonly AppBuilderPage[],
  runtimeModels: ReadonlyMap<string, AppBuilderModel>,
  runtimeForms: ReadonlyMap<string, AppBuilderForm>,
  compiledByKey: ReadonlyMap<string, AppBuilderCompiledModel>,
  actor: Pick<AppBuilderActor, 'roles' | 'userId'>,
): AppBuilderPage[] {
  const hasForm = (key: string | undefined, model: string, operation?: AppBuilderForm['operation']) => {
    if (!key) return false;
    const form = runtimeForms.get(key);
    return Boolean(form && form.model === model && (!operation || form.operation === operation));
  };
  const basePages: AppBuilderPage[] = [];
  for (const page of pages) {
    if (!roleAllowedForAppBuilder(page.roles, actor.roles)) continue;
    const model = runtimeModels.get(page.model);
    if (!model) continue;
    if (page.component === 'list') {
      if (!page.viewKey || !model.views.some((view) => view.key === page.viewKey)) continue;
      const actionFormKeys = (page.actionFormKeys ?? []).filter((key) => hasForm(key, page.model, 'action'));
      basePages.push({
        ...page,
        ...(page.formKey && hasForm(page.formKey, page.model) ? {} : { formKey: undefined }),
        ...(hasForm(page.createFormKey, page.model, 'create') ? {} : { createFormKey: undefined }),
        ...(hasForm(page.editFormKey, page.model, 'edit') ? {} : { editFormKey: undefined }),
        ...(actionFormKeys.length ? { actionFormKeys } : { actionFormKeys: undefined }),
      });
    } else if (page.component === 'detail') {
      const actionFormKeys = (page.actionFormKeys ?? []).filter((key) => hasForm(key, page.model, 'action'));
      basePages.push({
        ...page,
        ...(hasForm(page.formKey, page.model) ? {} : { formKey: undefined }),
        ...(hasForm(page.editFormKey, page.model, 'edit') ? {} : { editFormKey: undefined }),
        ...(actionFormKeys.length ? { actionFormKeys } : { actionFormKeys: undefined }),
        relatedLists: filterRuntimeRelatedLists(page, runtimeModels, runtimeForms, compiledByKey, actor),
      });
    } else if (page.formKey && hasForm(page.formKey, page.model)) {
      basePages.push({ ...page });
    }
  }
  const allowedKeys = new Set(basePages.map((page) => page.key));
  return basePages.map((page) => {
    if (page.component === 'list' && page.detailPageKey && !allowedKeys.has(page.detailPageKey)) {
      const rest = { ...page };
      delete rest.detailPageKey;
      return rest;
    }
    if (page.component === 'detail' && page.relatedLists?.length) {
      const relatedLists = page.relatedLists.map((related) => {
        if (!related.detailPageKey || allowedKeys.has(related.detailPageKey)) return related;
        const rest = { ...related };
        delete rest.detailPageKey;
        if (rest.createSuccess === 'detail') delete rest.createSuccess;
        return rest;
      });
      return { ...page, relatedLists: relatedLists.length ? relatedLists : undefined };
    }
    return page;
  });
}

function filterRuntimeNavigation(
  navigation: readonly AppBuilderNavigation[],
  allowedPages: ReadonlySet<string>,
  actor: Pick<AppBuilderActor, 'roles' | 'userId'>,
): AppBuilderNavigation[] {
  return navigation.filter(
    (item) => roleAllowedForAppBuilder(item.roles, actor.roles) && allowedPages.has(item.pageKey),
  );
}

function resolveHomePageKey(
  definition: AppBuilderDefinition,
  allowedPages: ReadonlySet<string>,
  pages: readonly AppBuilderPage[],
  actor: Pick<AppBuilderActor, 'roles' | 'userId'>,
): string | null {
  for (const role of actor.roles) {
    const entry = definition.home.roleEntries.find((item) => item.role === role && allowedPages.has(item.pageKey));
    if (entry) return entry.pageKey;
  }
  if (allowedPages.has(definition.home.defaultPageKey)) return definition.home.defaultPageKey;
  return pages[0]?.key ?? null;
}

/** 按当前 actor 裁剪完整运行时配置。 */
export function buildAppBuilderRuntimeConfig(input: AppBuilderRuntimeConfigInput): AppBuilderRuntime {
  const compiledByKey = new Map(input.manifest.models.map((model) => [model.key, model]));
  const runtimeModels: AppBuilderModel[] = [];
  for (const model of input.definition.models) {
    const compiled = compiledByKey.get(model.key);
    if (!compiled) continue;
    const filtered = filterRuntimeModel(model, compiled, input.actor, compiledByKey);
    if (filtered) runtimeModels.push(filtered);
  }
  const runtimeModelsByKey = new Map(runtimeModels.map((model) => [model.key, model]));

  const runtimeForms: AppBuilderForm[] = [];
  for (const form of input.definition.forms) {
    const filtered = filterRuntimeForm(
      form,
      runtimeModelsByKey.get(form.model),
      compiledByKey.get(form.model),
      input.actor,
      compiledByKey,
    );
    if (filtered) runtimeForms.push(filtered);
  }
  const runtimeFormsByKey = new Map(runtimeForms.map((form) => [form.key, form]));
  const runtimePages = filterRuntimePages(
    input.definition.pages,
    runtimeModelsByKey,
    runtimeFormsByKey,
    compiledByKey,
    input.actor,
  );
  const allowedPageKeys = new Set(runtimePages.map((page) => page.key));
  const navigation = filterRuntimeNavigation(input.definition.navigation, allowedPageKeys, input.actor);
  const homePageKey = resolveHomePageKey(input.definition, allowedPageKeys, runtimePages, input.actor);
  return {
    appId: input.appId,
    appName: input.appName,
    version: input.version,
    models: runtimeModels,
    forms: runtimeForms,
    pages: runtimePages,
    navigation,
    homePageKey,
  };
}
