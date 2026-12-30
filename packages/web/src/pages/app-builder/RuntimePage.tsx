import { useState } from 'react';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { Button, Empty, Select, TabPane, Tabs, Tag, Toast, Typography } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import { ArrowLeft, Download, Settings2 } from 'lucide-react';
import ConfigurableTable from '@/components/ConfigurableTable';
import PageLoading from '@/components/PageLoading';
import { ListSearchToolbar } from '@/components/list-page';
import { CreateButton, RefreshButton } from '@/components/toolbar-controls';
import { FilterSelect, KeywordInput } from '@/components/search-filters';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import { usePageSearch, optionalStringField } from '@/lib/page-search';
import { useUrlTabState } from '@/hooks/useUrlTabState';
import { useListSearch } from '@/hooks/useListSearch';
import { useFilterQuery } from '@/hooks/useFilterQuery';
import { usePermission } from '@/hooks/usePermission';
import {
  appBuilderKeys,
  fetchAppBuilderRecordsExport,
  useAppBuilderRecords,
  useAppBuilderRuntime,
  useCreateAppBuilderRecord,
  useExecuteAppBuilderAction,
  useUpdateAppBuilderRecord,
} from '@/hooks/queries/app-builder';
import { listTableProps } from '@/utils/list-table-props';
import { downloadBlob } from '@/utils/download';
import { createLabelOptionsFromMap } from '@zenith/shared/core';
import { SORT_DIRECTION_OPTIONS, formatDynamicValue, normalizeRecordFormValues } from './definition-utils';
import { resolveRuntimeAccess } from './runtime-access';
import { RecordDetailSheet, RecordFormModal } from './runtime-record-modal';
import ChangesPanel from './changes-panel';
import AuditPanel from './audit-panel';
import type {
  AppBuilderAction,
  AppBuilderField,
  AppBuilderModel,
  AppBuilderRecord,
  AppBuilderRuntime,
  AppBuilderView,
} from '@zenith/shared/app-builder';
import './app-builder.css';

const runtimeRoute = getRouteApi('/protected/admin-shell/app-builder/$appId/runtime');

const RUNTIME_SEARCH_SCHEMA = {
  model: optionalStringField(),
  view: optionalStringField(),
};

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

function initialRecordFormValues(
  fields: AppBuilderField[],
  values?: Record<string, string | number | boolean | null>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = values?.[field.key];
    if (raw === null || raw === undefined) continue;
    if (field.type === 'boolean') result[field.key] = raw ? 'true' : 'false';
    else result[field.key] = raw;
  }
  return result;
}

function escapeCsvCell(value: unknown): string {
  const text =
    typeof value === 'string' ? value : typeof value === 'number' || typeof value === 'boolean' ? String(value) : '';
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

type RecordFormState =
  | {
      readonly key: string;
      readonly kind: 'create';
      readonly title: string;
      readonly okText: string;
      readonly fields: AppBuilderField[];
      readonly initialValues: Record<string, unknown>;
    }
  | {
      readonly key: string;
      readonly kind: 'edit';
      readonly title: string;
      readonly okText: string;
      readonly fields: AppBuilderField[];
      readonly initialValues: Record<string, unknown>;
      readonly record: AppBuilderRecord;
    }
  | {
      readonly key: string;
      readonly kind: 'action';
      readonly title: string;
      readonly okText: string;
      readonly fields: AppBuilderField[];
      readonly initialValues: Record<string, unknown>;
      readonly record: AppBuilderRecord;
      readonly action: AppBuilderAction;
    };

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

function ModelRuntime({
  appId,
  runtime,
  model,
  selectedViewKey,
  onViewChange,
}: Readonly<{
  appId: number;
  runtime: AppBuilderRuntime;
  model: AppBuilderModel;
  selectedViewKey: string | undefined;
  onViewChange: (viewKey: string) => void;
}>) {
  const access = resolveRuntimeAccess(model);
  const view = model.views.find((item) => item.key === selectedViewKey) ?? model.views[0];
  const [formState, setFormState] = useState<RecordFormState | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);

  const page = useListSearch<RuntimeSearchParams>({
    defaults: defaultRuntimeSearch(view),
    listKey: appBuilderKeys.records(appId, model.key),
  });

  const filterFields = (view?.filters ?? [])
    .map((key) => access.readableFields.find((field) => field.key === key))
    .filter((field): field is AppBuilderField => Boolean(field));

  const { keyword, filters, sortField, sortDirection } = page.submittedParams;
  const filterQuery = useFilterQuery({
    search: keyword.trim(),
    filters: encodeRuntimeFilters(filters, model.fields),
    sortField,
    sortDirection,
  });

  const recordsQuery = useAppBuilderRecords(appId, model.key, {
    page: page.page,
    pageSize: page.pageSize,
    ...filterQuery,
  });

  const createRecord = useCreateAppBuilderRecord();
  const updateRecord = useUpdateAppBuilderRecord();
  const executeAction = useExecuteAppBuilderAction();

  const canCreate = access.operations.has('create') && access.createFields.length > 0;
  const canUpdate = access.operations.has('update') && access.updateFields.length > 0;
  const canExport = access.operations.has('export');
  const visibleFields = access.readableFields;
  const viewFieldKeys = view?.columns.filter((key) => visibleFields.some((field) => field.key === key)) ?? [];
  const columnFields = (viewFieldKeys.length > 0 ? viewFieldKeys : visibleFields.map((field) => field.key))
    .map((key) => visibleFields.find((field) => field.key === key))
    .filter((field): field is AppBuilderField => Boolean(field));

  const handleReset = () => {
    page.applySearch(defaultRuntimeSearch(view));
  };

  const openCreate = () => {
    if (access.createFields.length === 0) {
      Toast.warning('当前角色没有可写入字段');
      return;
    }
    setFormState({
      key: `create-${model.key}-${Date.now()}`,
      kind: 'create',
      title: `新增${model.label || model.key}`,
      okText: '创建',
      fields: access.createFields,
      initialValues: {},
    });
  };

  const openEdit = (record: AppBuilderRecord) => {
    if (access.updateFields.length === 0) {
      Toast.warning('当前角色没有可更新字段');
      return;
    }
    setFormState({
      key: `edit-${model.key}-${record.id}-${record.revision}`,
      kind: 'edit',
      title: `编辑${model.label || model.key} #${record.id}`,
      okText: '保存',
      fields: access.updateFields,
      initialValues: initialRecordFormValues(access.updateFields, record.values),
      record,
    });
  };

  const openAction = (action: AppBuilderAction, record: AppBuilderRecord) => {
    const actionFields =
      action.kind === 'archive'
        ? []
        : action.fields
            .map((key) => model.fields.find((field) => field.key === key))
            .filter((field): field is AppBuilderField => Boolean(field));
    setFormState({
      key: `action-${model.key}-${record.id}-${record.revision}-${action.key}`,
      kind: 'action',
      title: `${action.label || action.key} · #${record.id}`,
      okText: action.approval ? '提交审批' : '执行',
      fields: actionFields,
      initialValues: initialRecordFormValues(actionFields, record.values),
      record,
      action,
    });
  };

  const handleSubmitForm = async (rawValues: Record<string, unknown>) => {
    if (!formState) return;
    try {
      if (formState.kind === 'create') {
        const values = normalizeRecordFormValues(
          model,
          formState.fields.map((field) => field.key),
          rawValues,
        );
        await createRecord.mutateAsync({
          params: { id: appId, model: model.key },
          body: { values },
        });
        Toast.success('记录已创建');
      } else if (formState.kind === 'edit') {
        const values = normalizeRecordFormValues(
          model,
          formState.fields.map((field) => field.key),
          rawValues,
        );
        await updateRecord.mutateAsync({
          params: { id: appId, model: model.key, recordId: formState.record.id },
          body: { expectedRevision: formState.record.revision, values },
        });
        Toast.success('记录已更新');
      } else {
        const values = normalizeRecordFormValues(
          model,
          formState.fields.map((field) => field.key),
          rawValues,
        );
        const outcome = await executeAction.mutateAsync({
          params: { id: appId, model: model.key, recordId: formState.record.id },
          body: {
            action: formState.action.key,
            expectedRevision: formState.record.revision,
            values,
          },
        });
        Toast.success(outcome.change ? '已提交审批，等待审批人处理' : '动作已执行');
      }
      setFormState(null);
    } catch {
      // 请求层已经显示错误提示，保留表单供用户修改
    }
  };

  const handleExport = async () => {
    try {
      const exported = await fetchAppBuilderRecordsExport(appId, model.key, filterQuery);
      const header = exported.columns
        .map((key) => escapeCsvCell(visibleFields.find((field) => field.key === key)?.label || key))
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
      // 请求层已经显示错误提示
    }
  };

  const handleViewChange = (viewKey: string) => {
    const nextView = model.views.find((item) => item.key === viewKey);
    onViewChange(viewKey);
    page.applySearch(defaultRuntimeSearch(nextView));
  };

  const columns: ColumnProps<AppBuilderRecord>[] = [
    ...columnFields.map((field, index) => ({
      title: field.label || field.key,
      key: field.key,
      ...(index === 0 ? { minWidth: 180 } : { width: 170 }),
      render: (_value: unknown, record: AppBuilderRecord) => formatDynamicValue(record.values[field.key]),
    })),
  ];

  if (columns.length === 0) {
    columns.push({
      title: '记录',
      key: '__record',
      minWidth: 180,
      render: (_value, record) => `#${record.id}`,
    });
  }

  const actionCount = model.actions.length;
  const operationWidth = canUpdate && actionCount > 0 ? 180 : canUpdate ? 150 : actionCount > 0 ? 120 : 100;
  columns.push(
    createOperationColumn<AppBuilderRecord>({
      width: operationWidth,
      desktopInlineKeys: ['detail', 'edit'],
      actions: (record) => [
        {
          key: 'detail',
          label: '详情',
          onClick: () => setDetailId(record.id),
        },
        {
          key: 'edit',
          label: '编辑',
          hidden: !canUpdate,
          onClick: () => {
            setDetailId(null);
            openEdit(record);
          },
        },
        ...model.actions.map((action) => ({
          key: `action:${action.key}`,
          label: action.label || action.key,
          danger: action.kind === 'archive',
          onClick: () => {
            setDetailId(null);
            openAction(action, record);
          },
        })),
      ],
    }),
  );

  const submitting =
    formState?.kind === 'create'
      ? createRecord.isPending
      : formState?.kind === 'edit'
        ? updateRecord.isPending
        : executeAction.isPending;

  const sortFieldOptions = visibleFields.map((field) => ({
    value: field.key,
    label: field.label || field.key,
  }));

  const filterControls = (
    <>
      {filterFields.map((field) => (
        <FilterFieldControl
          key={field.key}
          field={field}
          value={page.draftParams.filters[field.key] ?? ''}
          onChange={(value) =>
            page.setDraftParams((previous) => ({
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
        value={page.draftParams.sortField || undefined}
        optionList={sortFieldOptions}
        onChange={(value) => {
          const next = typeof value === 'string' ? value : '';
          page.setDraftParams((previous) => ({
            ...previous,
            sortField: next,
            sortDirection: next ? previous.sortDirection || 'asc' : '',
          }));
        }}
      />
      <Select
        placeholder="排序方向"
        style={{ width: 100 }}
        disabled={!page.draftParams.sortField}
        value={page.draftParams.sortDirection || undefined}
        optionList={SORT_DIRECTION_OPTIONS}
        onChange={(value) => {
          if (value === 'asc' || value === 'desc') {
            page.setDraftParams((previous) => ({ ...previous, sortDirection: value }));
          }
        }}
      />
    </>
  );

  return (
    <div className="app-builder-model-section">
      <ListSearchToolbar
        keyword={
          <KeywordInput
            placeholder={view ? `搜索${view.label || ''}记录` : '搜索记录'}
            {...page.bindKeyword('keyword')}
          />
        }
        filters={filterControls}
        onSearch={page.handleSearch}
        onReset={handleReset}
        create={canCreate ? <CreateButton permission="app-builder:runtime:access" onClick={openCreate} /> : undefined}
        actions={
          <>
            {model.views.length > 1 && view && (
              <Select
                value={view.key}
                style={{ width: 150 }}
                optionList={model.views.map((item) => ({ value: item.key, label: item.label || item.key }))}
                onChange={(value) => {
                  if (typeof value === 'string') handleViewChange(value);
                }}
              />
            )}
            {canExport && (
              <Button theme="light" icon={<Download size={14} />} onClick={() => void handleExport()}>
                导出
              </Button>
            )}
          </>
        }
      />
      <div className="app-builder-runtime-toolbar">
        <Typography.Text type="tertiary" size="small">
          当前视图：{view ? view.label || view.key : '全部字段'}
          {sortField ? ` · 排序 ${sortField} ${sortDirection === 'desc' ? '降序' : '升序'}` : ' · 默认排序'}
        </Typography.Text>
        <RefreshButton size="small" loading={recordsQuery.isFetching} onClick={() => void recordsQuery.refetch()} />
      </div>
      <ConfigurableTable<AppBuilderRecord>
        columns={columns}
        {...listTableProps(recordsQuery, { pagination: page.buildPagination })}
        empty={<Empty description="暂无记录" />}
      />

      {detailId !== null && (
        <RecordDetailSheet
          appId={appId}
          model={model}
          recordId={detailId}
          fields={visibleFields}
          canUpdate={canUpdate}
          onClose={() => setDetailId(null)}
          onEdit={(record) => {
            setDetailId(null);
            openEdit(record);
          }}
          onAction={(action, record) => {
            setDetailId(null);
            openAction(action, record);
          }}
        />
      )}

      {formState && (
        <RecordFormModal
          key={formState.key}
          appId={appId}
          model={model}
          runtime={runtime}
          fields={formState.fields}
          initialValues={formState.initialValues}
          title={formState.title}
          okText={formState.okText}
          submitting={submitting}
          onCancel={() => setFormState(null)}
          onSubmit={handleSubmitForm}
        />
      )}
    </div>
  );
}

function RuntimeWorkspace({ appId, runtime }: Readonly<{ appId: number; runtime: AppBuilderRuntime }>) {
  const navigate = useNavigate();
  const { hasPermission } = usePermission();
  const { values, set } = usePageSearch(RUNTIME_SEARCH_SCHEMA);
  const [activeTab, setActiveTab] = useUrlTabState(['records', 'changes', 'audit'] as const, 'records');
  const canDesign = hasPermission('app-builder:design:manage');
  const canReadAudit = hasPermission('app-builder:audit:read');
  const visibleTab = activeTab === 'audit' && !canReadAudit ? 'records' : activeTab;

  const selectedModel = runtime.models.find((model) => model.key === values.model) ?? runtime.models[0];

  const handleModelChange = (value: unknown) => {
    const key = typeof value === 'string' ? value : '';
    const nextModel = runtime.models.find((model) => model.key === key);
    if (!nextModel) return;
    set({ model: nextModel.key, view: nextModel.views[0]?.key });
  };

  return (
    <div className="page-container page-tabs-page app-builder-page">
      <div className="app-builder-header">
        <div className="app-builder-header__title">
          <Button
            theme="borderless"
            icon={<ArrowLeft size={14} />}
            onClick={() => void navigate({ to: canDesign ? '/app-builder' : '/app-builder/catalog' })}
          >
            {canDesign ? '应用列表' : '应用目录'}
          </Button>
          <Typography.Title heading={5} style={{ margin: 0 }}>
            {runtime.appName}
          </Typography.Title>
          <Tag color="blue">运行版本 v{runtime.version}</Tag>
        </div>
        <div className="app-builder-header__actions">
          {selectedModel && (
            <Select
              value={selectedModel.key}
              style={{ width: 190 }}
              optionList={runtime.models.map((model) => ({
                value: model.key,
                label: model.label || model.key,
              }))}
              onChange={handleModelChange}
            />
          )}
          {hasPermission('app-builder:design:manage') && (
            <Button
              icon={<Settings2 size={14} />}
              onClick={() => void navigate({ to: '/app-builder/$appId', params: { appId: String(appId) } })}
            >
              设计工作台
            </Button>
          )}
        </div>
      </div>

      <Tabs
        collapsible="auto"
        activeKey={visibleTab}
        onChange={(key) => setActiveTab(key as 'records' | 'changes' | 'audit')}
        type="line"
        lazyRender
        keepDOM={false}
      >
        <TabPane tab="业务数据" itemKey="records">
          {selectedModel ? (
            <ModelRuntime
              key={`${appId}:${selectedModel.key}`}
              appId={appId}
              runtime={runtime}
              model={selectedModel}
              selectedViewKey={values.view}
              onViewChange={(viewKey) => set({ view: viewKey })}
            />
          ) : (
            <Empty description="当前账号没有可访问的模型" />
          )}
        </TabPane>
        <TabPane tab="审批变更" itemKey="changes">
          <ChangesPanel appId={appId} />
        </TabPane>
        {canReadAudit && (
          <TabPane tab="审计日志" itemKey="audit">
            <AuditPanel appId={appId} />
          </TabPane>
        )}
      </Tabs>
    </div>
  );
}

export default function AppBuilderRuntimePage() {
  const { appId: appIdParam } = runtimeRoute.useParams();
  const appId = Number(appIdParam);
  const navigate = useNavigate();
  const { hasPermission } = usePermission();
  const canDesign = hasPermission('app-builder:design:manage');
  const backTo = canDesign ? '/app-builder' : '/app-builder/catalog';
  const backLabel = canDesign ? '返回应用列表' : '返回应用目录';
  const runtimeQuery = useAppBuilderRuntime(Number.isInteger(appId) && appId > 0 ? appId : undefined);

  if (runtimeQuery.isLoading) {
    return (
      <div className="page-container">
        <PageLoading inline />
      </div>
    );
  }

  const runtime = runtimeQuery.data;
  if (runtimeQuery.isError || !runtime) {
    return (
      <div className="page-container app-builder-page">
        <Empty description="应用尚未发布或当前账号无权访问运行时" />
        <div className="app-builder-inline-actions">
          <Button theme="borderless" icon={<ArrowLeft size={14} />} onClick={() => void navigate({ to: backTo })}>
            {backLabel}
          </Button>
        </div>
      </div>
    );
  }

  if (runtime.models.length === 0) {
    return (
      <div className="page-container app-builder-page">
        <Empty description="当前账号没有可访问的模型，请联系管理员配置模型权限策略" />
        <div className="app-builder-inline-actions">
          <Button theme="borderless" icon={<ArrowLeft size={14} />} onClick={() => void navigate({ to: backTo })}>
            {backLabel}
          </Button>
        </div>
      </div>
    );
  }

  return <RuntimeWorkspace appId={appId} runtime={runtime} />;
}
