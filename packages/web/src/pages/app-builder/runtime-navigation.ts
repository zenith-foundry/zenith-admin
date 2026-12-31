import {
  APP_BUILDER_PARENT_LIST_PARAM_KEY,
  APP_BUILDER_PARENT_PAGE_PARAM_KEY,
  APP_BUILDER_PARENT_RECORD_PARAM_KEY,
  APP_BUILDER_RECORD_PARAM_KEY,
} from '@zenith/shared/app-builder';

/** 运行态页面跳转只写已声明且实际使用的类型化参数。 */
export interface RuntimePageNavigation {
  readonly recordId?: number;
  readonly parentPageKey?: string;
  readonly parentRecordId?: number;
  readonly parentRelatedListKey?: string;
}

export type RuntimeOpenPage = (pageKey: string, navigation?: RuntimePageNavigation) => void;

export function runtimeNavigationSearch(navigation?: RuntimePageNavigation): Record<string, string> {
  if (!navigation) return {};
  const search: Record<string, string> = {};
  if (navigation.recordId !== undefined) search[APP_BUILDER_RECORD_PARAM_KEY] = String(navigation.recordId);
  if (navigation.parentPageKey) search[APP_BUILDER_PARENT_PAGE_PARAM_KEY] = navigation.parentPageKey;
  if (navigation.parentRecordId !== undefined) {
    search[APP_BUILDER_PARENT_RECORD_PARAM_KEY] = String(navigation.parentRecordId);
  }
  if (navigation.parentRelatedListKey) {
    search[APP_BUILDER_PARENT_LIST_PARAM_KEY] = navigation.parentRelatedListKey;
  }
  return search;
}
