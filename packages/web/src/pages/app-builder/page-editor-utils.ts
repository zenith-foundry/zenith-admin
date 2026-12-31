import { createLabelOptionsFromMap } from '@zenith/shared/core';
import {
  APP_BUILDER_PAGE_PARAM_TYPES,
  APP_BUILDER_RELATED_CREATE_SUCCESS_MODES,
  type AppBuilderDefinition,
  type AppBuilderPage,
  type AppBuilderPageParam,
  type AppBuilderPageParamBinding,
  type AppBuilderPageParamType,
  type AppBuilderRelatedCreateSuccessMode,
  type AppBuilderRelatedList,
} from '@zenith/shared/app-builder';
import { nextUniqueKey } from './definition-utils';

export const PAGE_PARAM_TYPE_LABELS: Record<AppBuilderPageParamType, string> = {
  text: '文本',
  integer: '整数',
  decimal: '小数',
  boolean: '布尔',
  date: '日期',
  enum: '枚举',
  record: '记录引用',
};

export const PAGE_PARAM_TYPE_OPTIONS = createLabelOptionsFromMap(PAGE_PARAM_TYPE_LABELS);

export const RELATED_CREATE_SUCCESS_LABELS: Record<AppBuilderRelatedCreateSuccessMode, string> = {
  refresh: '刷新当前关联列表',
  detail: '进入子记录详情',
};

export const RELATED_CREATE_SUCCESS_OPTIONS = createLabelOptionsFromMap(RELATED_CREATE_SUCCESS_LABELS);

export const PAGE_PARAM_TYPES = APP_BUILDER_PAGE_PARAM_TYPES;
export const RELATED_CREATE_SUCCESS_MODES = APP_BUILDER_RELATED_CREATE_SUCCESS_MODES;

export function nextRelatedListKey(page: AppBuilderPage): string {
  return nextUniqueKey(
    `related_${(page.relatedLists?.length ?? 0) + 1}`,
    (page.relatedLists ?? []).map((item) => item.key),
  );
}

export function createStarterRelatedList(
  definition: AppBuilderDefinition,
  page: AppBuilderPage,
): AppBuilderRelatedList {
  const childModel =
    definition.models.find(
      (model) =>
        model.fields.some((field) => field.type === 'relation' && field.targetModel === page.model) &&
        model.views.length > 0,
    ) ??
    definition.models.find((model) =>
      model.fields.some((field) => field.type === 'relation' && field.targetModel === page.model),
    ) ??
    definition.models.find((model) => model.key !== page.model) ??
    definition.models[0];
  const relationField = childModel?.fields.find(
    (field) => field.type === 'relation' && field.targetModel === page.model,
  );
  return {
    key: nextRelatedListKey(page),
    label: `关联列表 ${(page.relatedLists?.length ?? 0) + 1}`,
    model: childModel?.key ?? '',
    relationField: relationField?.key ?? childModel?.fields[0]?.key ?? '',
    viewKey: childModel?.views[0]?.key ?? '',
  };
}

export function nextPageParamKey(page: AppBuilderPage): string {
  return nextUniqueKey(
    `param_${(page.params?.length ?? 0) + 1}`,
    (page.params ?? []).map((item) => item.key),
  );
}

export function createStarterPageParam(page: AppBuilderPage): AppBuilderPageParam {
  return {
    key: nextPageParamKey(page),
    label: `参数 ${(page.params?.length ?? 0) + 1}`,
    type: 'text',
  };
}

export function createStarterPageParamBinding(page: AppBuilderPage): AppBuilderPageParamBinding {
  const declared = new Set((page.paramBindings ?? []).map((item) => item.param));
  const param = (page.params ?? []).find((item) => !declared.has(item.key)) ?? page.params?.[0];
  return { param: param?.key ?? '', field: '' };
}
