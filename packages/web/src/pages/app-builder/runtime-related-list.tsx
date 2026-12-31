import { useState } from 'react';
import { Empty, Select, Tag, Typography } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import ConfigurableTable from '@/components/ConfigurableTable';
import { ListSearchToolbar } from '@/components/list-page';
import { CreateButton, RefreshButton } from '@/components/toolbar-controls';
import { KeywordInput } from '@/components/search-filters';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import { useListSearch } from '@/hooks/useListSearch';
import { useFilterQuery } from '@/hooks/useFilterQuery';
import { appBuilderKeys, useAppBuilderRelatedRecords } from '@/hooks/queries/app-builder';
import { listTableProps } from '@/utils/list-table-props';
import type {
  AppBuilderActionOutcome,
  AppBuilderField,
  AppBuilderModel,
  AppBuilderPage,
  AppBuilderRecord,
  AppBuilderRelatedList,
  AppBuilderRuntime,
  AppBuilderView,
} from '@zenith/shared/app-builder';
import { SORT_DIRECTION_OPTIONS, formatDynamicValue } from './definition-utils';
import { resolveRuntimeAccess } from './runtime-access';
import { RuntimeForm } from './runtime-form';
import type { RuntimeOpenPage } from './runtime-navigation';
import {
  FilterFieldControl,
  defaultRuntimeSearch,
  encodeRuntimeFilters,
  type RuntimeSearchParams,
} from './runtime-list-shared';

export interface RuntimeRelatedListProps {
  readonly appId: number;
  readonly runtime: AppBuilderRuntime;
  readonly parentPage: AppBuilderPage;
  readonly relatedList: AppBuilderRelatedList;
  readonly parentRecordId: number | undefined;
  readonly parentRecord?: AppBuilderRecord;
  readonly parentModel?: AppBuilderModel;
  readonly preview: boolean;
  readonly onOpenPage: RuntimeOpenPage;
}

function parentDisplayValue(
  parentModel: AppBuilderModel | undefined,
  parentRecord: AppBuilderRecord | undefined,
  parentRecordId: number | undefined,
): string {
  if (!parentRecord) return parentRecordId ? `#${parentRecordId}` : '当前父记录（预览）';
  const labelField =
    parentModel?.fields.find((field) => field.key === 'name') ??
    parentModel?.fields.find(
      (field) =>
        parentRecord.values[field.key] !== null &&
        parentRecord.values[field.key] !== undefined &&
        parentRecord.values[field.key] !== '',
    );
  const text = labelField ? formatDynamicValue(parentRecord.values[labelField.key]) : '';
  return text && text !== '—' ? `${text} (#${parentRecord.id})` : `#${parentRecord.id}`;
}

export function RuntimeRelatedList({
  appId,
  runtime,
  parentPage,
  relatedList,
  parentRecordId,
  parentRecord,
  parentModel,
  preview,
  onOpenPage,
}: Readonly<RuntimeRelatedListProps>) {
  const childModel = runtime.models.find((model) => model.key === relatedList.model);
  const view = childModel?.views.find((item) => item.key === relatedList.viewKey);
  if (!childModel || !view) {
    return <Empty description="关联列表缺少可访问的子模型或视图" />;
  }
  return (
    <RuntimeRelatedListContent
      appId={appId}
      runtime={runtime}
      parentPage={parentPage}
      relatedList={relatedList}
      parentRecordId={parentRecordId}
      parentRecord={parentRecord}
      parentModel={parentModel}
      preview={preview}
      onOpenPage={onOpenPage}
      childModel={childModel}
      view={view}
    />
  );
}

function RuntimeRelatedListContent({
  appId,
  runtime,
  parentPage,
  relatedList,
  parentRecordId,
  parentRecord,
  parentModel,
  preview,
  onOpenPage,
  childModel,
  view,
}: Readonly<
  RuntimeRelatedListProps & {
    childModel: AppBuilderModel;
    view: AppBuilderView;
  }
>) {
  const [formOpen, setFormOpen] = useState(false);
  const access = resolveRuntimeAccess(childModel, runtime.models);
  const pageState = useListSearch<RuntimeSearchParams>({
    defaults: defaultRuntimeSearch(view),
    listKey: appBuilderKeys.relatedRecords(appId, parentPage.key, relatedList.key, parentRecordId ?? 0),
  });
  const filterFields = view.filters
    .map((key) => access.readableFields.find((field) => field.key === key))
    .filter((field): field is AppBuilderField => Boolean(field));
  const { keyword, filters, sortField, sortDirection } = pageState.submittedParams;
  const filterQuery = useFilterQuery({
    search: keyword.trim(),
    filters: encodeRuntimeFilters(filters, childModel.fields),
    sortField,
    sortDirection,
  });
  const queryEnabled = !preview && Boolean(parentRecordId && parentRecordId > 0);
  const recordsQuery = useAppBuilderRelatedRecords(
    appId,
    parentPage.key,
    relatedList.key,
    parentRecordId ?? 0,
    { page: pageState.page, pageSize: pageState.pageSize, ...filterQuery },
    queryEnabled,
  );
  const createForm = relatedList.createFormKey
    ? runtime.forms.find(
        (form) =>
          form.key === relatedList.createFormKey && form.model === childModel.key && form.operation === 'create',
      )
    : undefined;
  const detailPage = relatedList.detailPageKey
    ? runtime.pages.find(
        (page) =>
          page.key === relatedList.detailPageKey && page.component === 'detail' && page.model === childModel.key,
      )
    : undefined;
  const relationField = childModel.fields.find((field) => field.key === relatedList.relationField);
  const contextFields = createForm
    ? [
        {
          fieldKey: relatedList.relationField,
          label: relationField?.label || relatedList.relationField,
          displayValue: parentDisplayValue(parentModel, parentRecord, parentRecordId),
        },
      ]
    : [];

  const columnFields = view.columns.length
    ? view.columns
        .map((key) => access.readableFields.find((field) => field.key === key))
        .filter((field): field is AppBuilderField => Boolean(field))
    : access.readableFields;
  const columns: ColumnProps<AppBuilderRecord>[] = columnFields.map((field, index) => ({
    title: field.label || field.key,
    key: field.key,
    ...(index === 0 ? { minWidth: 160 } : { width: 150 }),
    render: (_value: unknown, record: AppBuilderRecord) => formatDynamicValue(record.values[field.key]),
  }));
  if (columns.length === 0) {
    columns.push({
      title: '记录',
      key: '__record',
      minWidth: 160,
      render: (_value, record) => `#${record.id}`,
    });
  }
  if (detailPage) {
    columns.push(
      createOperationColumn<AppBuilderRecord>({
        width: 90,
        desktopInlineKeys: ['detail'],
        actions: (record) => [
          {
            key: 'detail',
            label: '查看',
            onClick: () =>
              onOpenPage(detailPage.key, {
                recordId: record.id,
                parentPageKey: parentPage.key,
                parentRecordId,
                parentRelatedListKey: relatedList.key,
              }),
          },
        ],
      }),
    );
  }
  const sortFieldOptions = columnFields.map((field) => ({
    value: field.key,
    label: field.label || field.key,
  }));

  const handleSubmitted = (outcome: AppBuilderActionOutcome) => {
    setFormOpen(false);
    if (relatedList.createSuccess === 'detail' && outcome.record && detailPage) {
      onOpenPage(detailPage.key, {
        recordId: outcome.record.id,
        parentPageKey: parentPage.key,
        parentRecordId,
        parentRelatedListKey: relatedList.key,
      });
    }
  };

  return (
    <section className="zx-panel app-builder-editor-section app-builder-related-list">
      <div className="app-builder-inline-actions">
        <Typography.Title heading={6} style={{ margin: 0 }}>
          {relatedList.label || relatedList.key}
        </Typography.Title>
        <Tag color="blue">{childModel.label || childModel.key}</Tag>
        <Typography.Text type="tertiary" size="small">
          关联字段 {relationField?.label || relatedList.relationField} · 视图「{view.label || view.key}」
        </Typography.Text>
      </div>
      {preview ? (
        <Empty description="预览模式不加载关联记录，也不读取真实父记录数据" />
      ) : recordsQuery.isError && !recordsQuery.data ? (
        <Empty description="关联记录加载失败或当前账号无权访问" />
      ) : (
        <ConfigurableTable<AppBuilderRecord>
          columns={columns}
          {...listTableProps(recordsQuery, { pagination: pageState.buildPagination })}
          empty={<Empty description="暂无关联记录" />}
        />
      )}
      {!preview && (
        <ListSearchToolbar
          keyword={
            <KeywordInput
              placeholder={`搜索${view.label || relatedList.label || '关联记录'}`}
              {...pageState.bindKeyword('keyword')}
            />
          }
          filters={
            <>
              {filterFields.map((field) => (
                <FilterFieldControl
                  key={field.key}
                  field={field}
                  value={pageState.draftParams.filters[field.key] ?? ''}
                  onChange={(value) =>
                    pageState.setDraftParams((previous) => ({
                      ...previous,
                      filters: { ...previous.filters, [field.key]: value },
                    }))
                  }
                />
              ))}
              <Select
                showClear
                placeholder="排序字段"
                style={{ width: 140 }}
                value={pageState.draftParams.sortField || undefined}
                optionList={sortFieldOptions}
                onChange={(value) => {
                  const next = typeof value === 'string' ? value : '';
                  pageState.setDraftParams((previous) => ({
                    ...previous,
                    sortField: next,
                    sortDirection: next ? previous.sortDirection || 'asc' : '',
                  }));
                }}
              />
              <Select
                placeholder="排序方向"
                style={{ width: 100 }}
                disabled={!pageState.draftParams.sortField}
                value={pageState.draftParams.sortDirection || undefined}
                optionList={SORT_DIRECTION_OPTIONS}
                onChange={(value) => {
                  if (value === 'asc' || value === 'desc') {
                    pageState.setDraftParams((previous) => ({ ...previous, sortDirection: value }));
                  }
                }}
              />
            </>
          }
          onSearch={pageState.handleSearch}
          onReset={() => pageState.applySearch(defaultRuntimeSearch(view))}
          create={
            createForm ? (
              <CreateButton onClick={() => setFormOpen(true)}>新增{childModel.label || '关联记录'}</CreateButton>
            ) : undefined
          }
          actions={
            <RefreshButton size="small" loading={recordsQuery.isFetching} onClick={() => void recordsQuery.refetch()} />
          }
        />
      )}
      {preview && createForm && (
        <div className="app-builder-inline-actions">
          <CreateButton onClick={() => setFormOpen(true)}>预览新增{childModel.label || '关联记录'}</CreateButton>
        </div>
      )}
      {formOpen && createForm && (
        <RuntimeForm
          key={`${createForm.key}-${parentPage.key}-${relatedList.key}-${parentRecordId ?? 'preview'}`}
          appId={appId}
          runtime={runtime}
          pageKey={parentPage.key}
          form={createForm}
          model={childModel}
          preview={preview}
          mode="modal"
          contextFields={contextFields}
          submitContext={{
            kind: 'related_parent',
            relatedListKey: relatedList.key,
            parentRecordId: parentRecordId ?? 0,
          }}
          onCancel={() => setFormOpen(false)}
          onSubmitted={handleSubmitted}
        />
      )}
    </section>
  );
}
