import type { AppBuilderDefinition, AppBuilderForm, AppBuilderPage, AppBuilderPageParam } from './definition';
import { APP_BUILDER_KEY_PATTERN } from './constants';

/** 记录页主记录上下文参数键；详情页与非新增表单页使用。 */
export const APP_BUILDER_RECORD_PARAM_KEY = 'recordId';
/** 从关联列表进入子记录详情时携带的父页面上下文（仅用于返回与刷新，不作为授权依据）。 */
export const APP_BUILDER_PARENT_PAGE_PARAM_KEY = 'parentPageKey';
export const APP_BUILDER_PARENT_RECORD_PARAM_KEY = 'parentRecordId';
export const APP_BUILDER_PARENT_LIST_PARAM_KEY = 'parentRelatedListKey';

export const APP_BUILDER_RESERVED_PAGE_PARAM_KEYS = [
  APP_BUILDER_RECORD_PARAM_KEY,
  APP_BUILDER_PARENT_PAGE_PARAM_KEY,
  APP_BUILDER_PARENT_RECORD_PARAM_KEY,
  APP_BUILDER_PARENT_LIST_PARAM_KEY,
] as const;

export type AppBuilderPageParamValue = string | number | boolean;

export interface AppBuilderPrimaryRecordContext {
  readonly key: typeof APP_BUILDER_RECORD_PARAM_KEY;
  readonly model: string;
  readonly required: boolean;
}

export interface AppBuilderPageContextSpec {
  /** 记录页主记录上下文：详情页与编辑 / 动作表单页的 recordId；新增表单为空。 */
  readonly primaryRecord: AppBuilderPrimaryRecordContext | null;
  /** 页面声明的通用有类型参数（仅表单页创建绑定时生效）。 */
  readonly params: readonly AppBuilderPageParam[];
  /** 参数到目标表单字段的绑定。 */
  readonly bindings: readonly { readonly param: string; readonly field: string }[];
  /** 页面是否被其它页面的关联列表配置为目标子记录详情页（允许携带父记录上下文返回）。 */
  readonly allowsParentContext: boolean;
}

export interface AppBuilderParentContext {
  readonly parentPageKey: string;
  readonly parentRecordId: number;
  readonly parentRelatedListKey: string;
}

function findPageForm(
  definition: Pick<AppBuilderDefinition, 'forms'>,
  page: AppBuilderPage,
): AppBuilderForm | undefined {
  if (!page.formKey) return undefined;
  return definition.forms.find((form) => form.key === page.formKey);
}

/** 根据已发布 / 已裁剪定义解析页面上下文规格。 */
export function resolveAppBuilderPageContext(
  definition: Pick<AppBuilderDefinition, 'pages' | 'forms'>,
  page: AppBuilderPage,
): AppBuilderPageContextSpec {
  const form = findPageForm(definition, page);
  const primaryRecord: AppBuilderPrimaryRecordContext | null =
    page.component === 'detail'
      ? { key: APP_BUILDER_RECORD_PARAM_KEY, model: page.model ?? '', required: true }
      : page.component === 'form' && form && form.operation !== 'create'
        ? { key: APP_BUILDER_RECORD_PARAM_KEY, model: page.model ?? '', required: true }
        : null;
  const bindingAllowed = page.component === 'form' && form?.operation === 'create';
  const params = bindingAllowed ? (page.params ?? []) : [];
  const bindings = bindingAllowed ? (page.paramBindings ?? []) : [];
  const allowsParentContext =
    page.component === 'detail' &&
    definition.pages.some(
      (candidate) =>
        candidate.key !== page.key &&
        (candidate.relatedLists ?? []).some((related) => related.detailPageKey === page.key),
    );
  return { primaryRecord, params, bindings, allowsParentContext };
}

/** 解析并校验单个参数值；格式不匹配返回 undefined。 */
export function parseAppBuilderParamValue(
  param: Pick<AppBuilderPageParam, 'type' | 'options'>,
  raw: unknown,
): AppBuilderPageParamValue | undefined {
  if (raw === null || raw === undefined) return undefined;
  switch (param.type) {
    case 'text': {
      if (typeof raw !== 'string') return undefined;
      return raw === '' ? undefined : raw;
    }
    case 'integer': {
      if (typeof raw === 'number') return Number.isSafeInteger(raw) ? raw : undefined;
      if (typeof raw !== 'string' || !/^-?\d+$/.test(raw.trim())) return undefined;
      const parsed = Number(raw.trim());
      return Number.isSafeInteger(parsed) ? parsed : undefined;
    }
    case 'record': {
      if (typeof raw === 'number') return Number.isSafeInteger(raw) && raw > 0 ? raw : undefined;
      if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw.trim())) return undefined;
      const parsed = Number(raw.trim());
      return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
    }
    case 'decimal': {
      const text =
        typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
      return /^-?\d{1,18}(?:\.\d{1,6})?$/.test(text) ? text : undefined;
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return raw;
      if (raw === 'true') return true;
      if (raw === 'false') return false;
      return undefined;
    }
    case 'date': {
      if (typeof raw !== 'string') return undefined;
      const text = raw.trim();
      return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : undefined;
    }
    case 'enum': {
      if (typeof raw !== 'string') return undefined;
      return (param.options ?? []).includes(raw) ? raw : undefined;
    }
    default:
      return undefined;
  }
}

export function serializeAppBuilderParamValue(value: AppBuilderPageParamValue): string {
  return typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value);
}

export function isAppBuilderKey(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && APP_BUILDER_KEY_PATTERN.test(value);
}

/** 校验并归一化父记录上下文；任一参数缺失或页面 / 关联列表不匹配时返回 undefined。 */
export function resolveAppBuilderParentContext(
  definition: Pick<AppBuilderDefinition, 'pages' | 'forms'>,
  page: AppBuilderPage,
  values: {
    parentPageKey?: string;
    parentRecordId?: number;
    parentRelatedListKey?: string;
  },
): AppBuilderParentContext | undefined {
  const { parentPageKey, parentRecordId, parentRelatedListKey } = values;
  if (!parentPageKey || !parentRelatedListKey || !parentRecordId || parentRecordId <= 0) return undefined;
  const parentPage = definition.pages.find((candidate) => candidate.key === parentPageKey);
  if (!parentPage || parentPage.component !== 'detail') return undefined;
  const related = (parentPage.relatedLists ?? []).find((item) => item.key === parentRelatedListKey);
  if (!related || related.detailPageKey !== page.key || related.model !== page.model) return undefined;
  return { parentPageKey, parentRecordId, parentRelatedListKey };
}
