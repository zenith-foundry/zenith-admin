import { useState } from 'react';
import { Button, Empty, Select, Tag, Toast, Typography } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import { Download } from 'lucide-react';
import ConfigurableTable from '@/components/ConfigurableTable';
import { ListSearchToolbar } from '@/components/list-page';
import { CreateButton, RefreshButton } from '@/components/toolbar-controls';
import { FilterSelect, KeywordInput } from '@/components/search-filters';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import { useListSearch } from '@/hooks/useListSearch';
import { useFilterQuery } from '@/hooks/useFilterQuery';
import { appBuilderKeys, fetchAppBuilderRecordsExport, useAppBuilderRecords } from '@/hooks/queries/app-builder';
import { listTableProps } from '@/utils/list-table-props';
import { downloadBlob } from '@/utils/download';
import { createLabelOptionsFromMap } from '@zenith/shared/core';
import type {
  AppBuilderField,
  AppBuilderForm,
  AppBuilderModel,
  AppBuilderPage,
  AppBuilderRecord,
  AppBuilderRuntime,
  AppBuilderView,
} from '@zenith/shared/app-builder';
import { SORT_DIRECTION_OPTIONS, formatDynamicValue } from './definition-utils';
import { resolveRuntimeAccess } from './runtime-access';
import { RuntimeForm } from './runtime-form';

const BOOLEAN_FILTER_OPTIONS = createLabelOptionsFromMap({ true: '是', false: '否' });

interface RuntimeSearchParams {
  keyword: string;
  filters: Record<string, string>;
  sortField: string;
  sortDirection: '' | 'asc' | 'desc';
}

function defaultRuntimeSearch(view: AppBuilderView | undefined): RuntimeSearchParams {
  return {
    keyword: '',
    filters: {},
    sortField: view?.sort?.field ?? '',
    sortDirection: view?.sort?.direction ?? '',
  };
}

function encodeRuntimeFilters(filters: Record<string, string>, fields: AppBuilderField[]): string {
  const result: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(filters)) {
    if (raw === undefined || raw === '') continue;
    const field = fields.find((item) => item.key === key);
    if (!field) continue;
    if (field.type === 'boolean') {
      if (raw === 'true' || raw === 'false') result[key] = raw === 'true';
    } else if (field.type === 'integer' || field.type === 'relation') {
      const value = Number(raw);
      if (Number.isFinite(value)) result[key] = Math.trunc(value);
    } else if (field.type === 'decimal') {
      if (/^-?\d{1,18}(?:\.\d{1,6})?$/.test(raw.trim())) result[key] = raw.trim();
    } else if (field.type === 'date') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) result[key] = raw.trim();
    } else if (field.type === 'text') {
      result[key] = { contains: raw };
    } else {
      result[key] = raw;
    }
  }
  return Object.keys(result).length > 0 ? JSON.stringify(result) : '';
}

function escapeCsvCell(value: unknown): string {
  const text =
    typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function FilterFieldControl({
  field,
  value,
  onChange,
}: Readonly<{
  field: AppBuilderField;
  value: string;
  onChange: (value: string) => void;
}>) {
  const label = field.label || field.key;
  if (field.type === 'boolean') {
    return (
      <FilterSelect
        placeholder={`全部${label}`}
        value={value || undefined}
        onChange={(next) => onChange(next ?? '')}
        items={BOOLEAN_FILTER_OPTIONS}
        width={140}
      />
    );
  }
  if (field.type === 'enum') {
    return (
      <FilterSelect
        placeholder={`全部${label}`}
        value={value || undefined}
        onChange={(next) => onChange(next ?? '')}
        items={(field.options ?? []).map((option) => ({ value: option, label: option }))}
        width={140}
      />
    );
  }
  return (
    <KeywordInput
      value={value}
      width={field.type === 'text' ? 170 : 150}
      placeholder={field.type === 'date' ? `${label} YYYY-MM-DD` : field.type === 'text' ? `包含${label}` : label}
      onChange={onChange}
    />
  );
}

export interface RuntimeListPageProps {
  readonly appId: number;
  readonly runtime: AppBuilderRuntime;
  readonly page: AppBuilderPage;
  readonly preview: boolean;
  readonly onOpenPage: (pageKey: string, recordId?: number) => void;
}

export default function RuntimeListPage(props: Readonly<RuntimeListPageProps>) {
  const model = props.runtime.models.find((item) => item.key === props.page.model);
  const view = model?.views.find((item) => item.key === props.page.viewKey) ?? model?.views[0];
  if (!model || !view) {
    return <Empty description="列表页面缺少可访问的模型或视图" />;
  }
  return <RuntimeListPageContent {...props} model={model} view={view} />;
}

function RuntimeListPageContent({
  appId,
  runtime,
  page,
  preview,
  onOpenPage,
  model,
  view,
}: Readonly<RuntimeListPageProps & { model: AppBuilderModel; view: AppBuilderView }>) {
  const [formState, setFormState] = useState<{
    form: AppBuilderForm;
    record?: AppBuilderRecord;
  } | null>(null);

  const pageState = useListSearch<RuntimeSearchParams>({
    defaults: defaultRuntimeSearch(view),
    listKey: appBuilderKeys.records(appId, model.key),
  });

  const access = resolveRuntimeAccess(model);
  const filterFields = view.filters
    .map((key) => access.readableFields.find((field) => field.key === key))
    .filter((field): field is AppBuilderField => Boolean(field));
  const { keyword, filters, sortField, sortDirection } = pageState.submittedParams;
  const filterQuery = useFilterQuery({
    search: keyword.trim(),
    filters: encodeRuntimeFilters(filters, model.fields),
    sortField,
    sortDirection,
  });
  const recordsQuery = useAppBuilderRecords(
    appId,
    model.key,
    { page: pageState.page, pageSize: pageState.pageSize, ...filterQuery },
    !preview,
  );

  const createForm = runtime.forms.find((form) => form.key === page.createFormKey);
  const editForm = runtime.forms.find((form) => form.key === page.editFormKey);
  const actionForms = (page.actionFormKeys ?? [])
    .map((key) => runtime.forms.find((form) => form.key === key))
    .filter((form): form is AppBuilderForm => Boolean(form));
  const detailPage = runtime.pages.find((item) => item.key === page.detailPageKey && item.component === 'detail');
  const canExport = access.operations.has('export');

  const columnFields = view.columns.length
    ? view.columns
        .map((key) => access.readableFields.find((field) => field.key === key))
        .filter((field): field is AppBuilderField => Boolean(field))
    : access.readableFields;
  const columns: ColumnProps<AppBuilderRecord>[] = columnFields.map((field, index) => ({
    title: field.label || field.key,
    key: field.key,
    ...(index === 0 ? { minWidth: 180 } : { width: 170 }),
    render: (_value: unknown, record: AppBuilderRecord) => formatDynamicValue(record.values[field.key]),
  }));
  if (columns.length === 0) {
    columns.push({
      title: '记录',
      key: '__record',
      minWidth: 180,
      render: (_value, record) => `#${record.id}`,
    });
  }
  const hasActions = Boolean(detailPage || editForm || actionForms.length);
  if (hasActions) {
    const actionCount = (detailPage ? 1 : 0) + (editForm ? 1 : 0) + actionForms.length;
    columns.push(
      createOperationColumn<AppBuilderRecord>({
        width: Math.min(300, 90 + actionCount * 72),
        desktopInlineKeys: ['detail', 'edit'],
        actions: (record) => [
          ...(detailPage
            ? [
                {
                  key: 'detail',
                  label: '详情',
                  onClick: () => onOpenPage(detailPage.key, record.id),
                },
              ]
            : []),
          ...(editForm
            ? [
                {
                  key: 'edit',
                  label: '编辑',
                  onClick: () => setFormState({ form: editForm, record }),
                },
              ]
            : []),
          ...actionForms.map((form) => ({
            key: `action:${form.key}`,
            label: form.label || form.key,
            onClick: () => setFormState({ form, record }),
          })),
        ],
      }),
    );
  }

  const handleReset = () => pageState.applySearch(defaultRuntimeSearch(view));

  const handleExport = async () => {
    try {
      const exported = await fetchAppBuilderRecordsExport(appId, model.key, filterQuery);
      const header = exported.columns
        .map((key) => escapeCsvCell(visibleFieldLabel(access.readableFields, key)))
        .join(',');
      const lines = exported.rows.map((record) =>
        exported.columns.map((key) => escapeCsvCell(formatDynamicValue(record.values[key]))).join(','),
      );
      downloadBlob(
        new Blob([`\uFEFF${[header, ...lines].join('\n')}`], { type: 'text/csv;charset=utf-8' }),
        `${model.key}-records.csv`,
      );
      Toast.success(`已导出 ${exported.rows.length} 条记录`);
    } catch {
      // 请求层已提示错误
    }
  };

  const sortFieldOptions = access.readableFields.map((field) => ({
    value: field.key,
    label: field.label || field.key,
  }));

  return (
    <div className="app-builder-model-section">
      <div className="app-builder-inline-actions">
        <Tag color="blue">{view.label || view.key}</Tag>
        <Typography.Text type="tertiary" size="small">
          {model.label || model.key} · 查询配置来自模型视图「{view.key}」
        </Typography.Text>
      </div>
      <ListSearchToolbar
        keyword={
          <KeywordInput
            placeholder={view.label ? `搜索${view.label}记录` : '搜索记录'}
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
        onReset={handleReset}
        create={
          createForm ? <CreateButton onClick={() => setFormState({ form: createForm })}>新增</CreateButton> : undefined
        }
        actions={
          <>
            {canExport && !preview && (
              <Button theme="light" icon={<Download size={14} />} onClick={() => void handleExport()}>
                导出
              </Button>
            )}
            <RefreshButton
              size="small"
              disabled={preview}
              loading={!preview && recordsQuery.isFetching}
              onClick={() => void recordsQuery.refetch()}
            />
          </>
        }
      />
      <ConfigurableTable<AppBuilderRecord>
        columns={columns}
        {...listTableProps(recordsQuery, { pagination: pageState.buildPagination })}
        empty={<Empty description={preview ? '预览模式不加载业务记录' : '暂无记录'} />}
      />
      {formState && (
        <RuntimeForm
          key={`${formState.form.key}-${formState.record?.id ?? 'new'}-${formState.record?.revision ?? 0}`}
          appId={appId}
          runtime={runtime}
          pageKey={page.key}
          form={formState.form}
          model={model}
          record={formState.record}
          preview={preview}
          mode="modal"
          onCancel={() => setFormState(null)}
          onSubmitted={() => setFormState(null)}
        />
      )}
    </div>
  );
}

function visibleFieldLabel(fields: readonly AppBuilderField[], key: string): string {
  return fields.find((field) => field.key === key)?.label || key;
}
