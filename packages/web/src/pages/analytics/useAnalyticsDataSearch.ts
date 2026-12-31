import { ANALYTICS_DEVICE_TYPES, analyticsEventSortFields, userBehaviorEventTypeEnum } from '@zenith/shared/analytics';
import { enumValueOf } from '@zenith/shared/core';
import { useFilterQuery } from '@/hooks/useFilterQuery';
import { useCursorPagination } from '@/components/list-page/CursorPagination';
import { formatDateTimeRangeValuesForApi } from '@/utils/date';
import { useServerTableSort } from '@/utils/table-columns';
import { numberOptionField, usePageSearchValue } from '@/lib/page-search';
import { useListSearch } from '@/hooks/useListSearch';
import { analyticsKeys, useAnalyticsEvents } from '@/hooks/queries/analytics';
import {
  ROLLUP_DAY_OPTIONS,
  defaultEventSearch,
  defaultMetaSearch,
  PAGE_SIZE,
  type EventSearchParams,
} from './analytics-data-shared';

const rollupDaysField = numberOptionField(
  ROLLUP_DAY_OPTIONS.map(({ value }) => value),
  30,
);

export function useAnalyticsDataSearch() {
  const eventList = useListSearch({
    urlKey: 'eventList',
    defaults: defaultEventSearch,
    listKey: analyticsKeys.data.eventsLists,
    pageSize: PAGE_SIZE,
  });
  const metaList = useListSearch({
    urlKey: 'metaList',
    defaults: defaultMetaSearch,
    listKey: analyticsKeys.data.metaLists,
    pageSize: PAGE_SIZE,
  });
  const [rollupDays, setRollupDays] = usePageSearchValue('rollup.days', rollupDaysField, { resetListPages: 'rollups' });
  return { eventList, metaList, rollupDays, setRollupDays };
}

export function useAnalyticsEventWindow(submittedEventSearch: EventSearchParams, pageSize: number, enabled: boolean) {
  // 已提交筛选 → 契约查询参数：列表与导出共用同一份映射
  const [startTime, endTime] = formatDateTimeRangeValuesForApi(submittedEventSearch.timeRange);
  const eventFilterQuery = useFilterQuery({
    eventType: enumValueOf(userBehaviorEventTypeEnum.options, submittedEventSearch.eventType),
    eventName: submittedEventSearch.eventName,
    username: submittedEventSearch.username,
    pagePath: submittedEventSearch.pagePath,
    pathMatch: submittedEventSearch.pathMatch,
    userId: submittedEventSearch.userId ? Number(submittedEventSearch.userId) || undefined : undefined,
    deviceType: enumValueOf(ANALYTICS_DEVICE_TYPES, submittedEventSearch.deviceType),
    startTime,
    endTime,
  });

  const { sort, sortColumn, changeSort } = useServerTableSort(analyticsEventSortFields, {
    urlKey: 'eventList',
    defaultSort: { sortBy: 'createdAt', sortOrder: 'desc' },
  });
  const eventQuery = { pageSize: pageSize, ...eventFilterQuery, ...sort };
  const eventNavigation = useCursorPagination(eventQuery);
  const eventsQuery = useAnalyticsEvents({ ...eventQuery, cursor: eventNavigation.cursor }, enabled);
  const eventTotal = useAnalyticsEvents(
    { ...eventQuery, pageSize: 1, includeTotal: true },
    enabled && eventNavigation.wantsCount,
  );
  return { eventsQuery, eventTotal, eventNavigation, eventFilterQuery, sortColumn, changeSort };
}
