import { useMemo, type ReactNode } from 'react';
import { Banner, Button, Empty, Tag, Typography } from '@douyinfe/semi-ui';
import {
  APP_BUILDER_PARENT_LIST_PARAM_KEY,
  APP_BUILDER_PARENT_PAGE_PARAM_KEY,
  APP_BUILDER_PARENT_RECORD_PARAM_KEY,
  APP_BUILDER_RECORD_PARAM_KEY,
  isAppBuilderKey,
  parseAppBuilderParamValue,
  resolveAppBuilderPageContext,
  resolveAppBuilderParentContext,
  serializeAppBuilderParamValue,
  type AppBuilderPage,
  type AppBuilderPageParam,
  type AppBuilderPageContextSpec,
  type AppBuilderPageParamValue,
  type AppBuilderRuntime,
} from '@zenith/shared/app-builder';
import { customField, optionalNumberField, usePageSearch, type PageSearchField } from '@/lib/page-search';
import RuntimeDetailPage from './runtime-detail-page';
import RuntimeFormPage from './runtime-form-page';
import RuntimeListPage from './runtime-list-page';
import RuntimeWorkbench from './runtime-workbench';
import type { RuntimeOpenPage } from './runtime-navigation';
import type { RuntimeFormContextField } from './runtime-form';

function keyField(): PageSearchField<string | undefined> {
  return customField<string | undefined>({
    parse: (raw) => (raw && isAppBuilderKey(raw) ? raw : undefined),
    serialize: (value) => (value ? value : null),
  });
}

function buildRuntimeSearchSchema(
  spec: AppBuilderPageContextSpec,
  component: AppBuilderPage['component'],
): Record<string, PageSearchField<unknown>> {
  const entries: Array<[string, PageSearchField<unknown>]> = [];
  const push = <T,>(key: string, field: PageSearchField<T>) => {
    entries.push([key, field as unknown as PageSearchField<unknown>]);
  };
  if (spec.primaryRecord || component === 'list') {
    push(APP_BUILDER_RECORD_PARAM_KEY, optionalNumberField({ integer: true, positive: true }));
  }
  if (spec.allowsParentContext) {
    push(APP_BUILDER_PARENT_PAGE_PARAM_KEY, keyField());
    push(APP_BUILDER_PARENT_RECORD_PARAM_KEY, optionalNumberField({ integer: true, positive: true }));
    push(APP_BUILDER_PARENT_LIST_PARAM_KEY, keyField());
  }
  for (const param of spec.params) {
    push(
      param.key,
      customField<AppBuilderPageParamValue | undefined>({
        parse: (raw) => parseAppBuilderParamValue(param, raw),
        serialize: (value) => (value === undefined || value === null ? null : serializeAppBuilderParamValue(value)),
      }),
    );
  }
  return Object.fromEntries(entries);
}

function formatParamDisplay(param: AppBuilderPageParam, value: AppBuilderPageParamValue): string {
  if (param.type === 'record') return `#${String(value)}`;
  return serializeAppBuilderParamValue(value);
}

export interface RuntimeWorkspaceProps {
  readonly appId: number;
  readonly runtime: AppBuilderRuntime;
  readonly pageKey?: string;
  readonly preview?: boolean;
  readonly backButton?: ReactNode;
  readonly headerActions?: ReactNode;
  readonly previewRole?: string;
  readonly onOpenPage: RuntimeOpenPage;
}

function RuntimeWorkspacePageContent({
  appId,
  runtime,
  page,
  preview,
  onOpenPage,
}: Readonly<{
  appId: number;
  runtime: AppBuilderRuntime;
  page: AppBuilderPage;
  preview: boolean;
  onOpenPage: RuntimeOpenPage;
}>) {
  const spec = useMemo(() => resolveAppBuilderPageContext(runtime, page), [runtime, page]);
  const schema = useMemo(() => buildRuntimeSearchSchema(spec, page.component), [spec, page.component]);
  const { values } = usePageSearch(schema);
  const valueMap = values as Record<string, unknown>;
  const recordId =
    spec.primaryRecord || page.component === 'list'
      ? (valueMap[APP_BUILDER_RECORD_PARAM_KEY] as number | undefined)
      : undefined;

  const paramValues = new Map<string, AppBuilderPageParamValue>();
  const missingParams: string[] = [];
  for (const param of spec.params) {
    const raw = valueMap[param.key];
    const parsed =
      raw === undefined
        ? param.defaultValue === undefined
          ? undefined
          : parseAppBuilderParamValue(param, param.defaultValue)
        : parseAppBuilderParamValue(param, raw);
    if (parsed === undefined) {
      if (param.required) missingParams.push(param.label);
      continue;
    }
    paramValues.set(param.key, parsed);
  }
  const parentContext = spec.allowsParentContext
    ? resolveAppBuilderParentContext(runtime, page, {
        parentPageKey:
          typeof valueMap[APP_BUILDER_PARENT_PAGE_PARAM_KEY] === 'string'
            ? (valueMap[APP_BUILDER_PARENT_PAGE_PARAM_KEY] as string)
            : undefined,
        parentRecordId:
          typeof valueMap[APP_BUILDER_PARENT_RECORD_PARAM_KEY] === 'number'
            ? (valueMap[APP_BUILDER_PARENT_RECORD_PARAM_KEY] as number)
            : undefined,
        parentRelatedListKey:
          typeof valueMap[APP_BUILDER_PARENT_LIST_PARAM_KEY] === 'string'
            ? (valueMap[APP_BUILDER_PARENT_LIST_PARAM_KEY] as string)
            : undefined,
      })
    : undefined;
  if (missingParams.length > 0 && !preview) {
    return <Empty description={`缺少必填页面参数：${missingParams.join('、')}，请从带完整参数的链接进入`} />;
  }
  const contextFields: RuntimeFormContextField[] = [];
  const boundParams: Record<string, AppBuilderPageParamValue> = {};
  for (const binding of spec.bindings) {
    const param = spec.params.find((item) => item.key === binding.param);
    if (!param) continue;
    const value = paramValues.get(param.key);
    if (value === undefined) continue;
    boundParams[param.key] = value;
    contextFields.push({
      fieldKey: binding.field,
      label: param.label,
      displayValue: formatParamDisplay(param, value),
    });
  }
  const submitContext = spec.bindings.length ? ({ kind: 'page_params', params: boundParams } as const) : undefined;
  const previewBindingContextFields =
    spec.bindings.length > 0
      ? spec.bindings.flatMap((binding) => {
          const param = spec.params.find((item) => item.key === binding.param);
          if (!param) return [];
          const value = paramValues.get(param.key);
          return [
            {
              fieldKey: binding.field,
              label: param.label,
              displayValue: value === undefined ? `${param.label}（预览上下文）` : formatParamDisplay(param, value),
            },
          ];
        })
      : [];
  const mergedContextFields = preview ? previewBindingContextFields : contextFields;

  if (page.component === 'workbench') {
    return <RuntimeWorkbench appId={appId} runtime={runtime} page={page} preview={preview} onOpenPage={onOpenPage} />;
  }
  if (page.component === 'list') {
    if (recordId !== undefined) {
      const fallbackDetail: AppBuilderPage = {
        key: page.key,
        label: page.label,
        component: 'detail',
        model: page.model ?? '',
        ...(page.formKey ? { formKey: page.formKey } : {}),
        ...(page.editFormKey ? { editFormKey: page.editFormKey } : {}),
        ...(page.actionFormKeys ? { actionFormKeys: page.actionFormKeys } : {}),
      };
      return (
        <div className="app-builder-model-section">
          <div className="app-builder-inline-actions">
            <Button size="small" theme="borderless" onClick={() => onOpenPage(page.key)}>
              返回列表
            </Button>
          </div>
          <RuntimeDetailPage
            appId={appId}
            runtime={runtime}
            page={fallbackDetail}
            preview={preview}
            recordId={recordId}
            onOpenPage={onOpenPage}
          />
        </div>
      );
    }
    return <RuntimeListPage appId={appId} runtime={runtime} page={page} preview={preview} onOpenPage={onOpenPage} />;
  }
  if (page.component === 'detail') {
    return (
      <RuntimeDetailPage
        appId={appId}
        runtime={runtime}
        page={page}
        preview={preview}
        recordId={recordId}
        parentContext={parentContext}
        onOpenPage={onOpenPage}
      />
    );
  }
  return (
    <RuntimeFormPage
      appId={appId}
      runtime={runtime}
      page={page}
      preview={preview}
      recordId={recordId}
      contextFields={mergedContextFields}
      submitContext={submitContext}
    />
  );
}

export default function RuntimeWorkspace({
  appId,
  runtime,
  pageKey,
  preview = false,
  backButton,
  headerActions,
  previewRole,
  onOpenPage,
}: Readonly<RuntimeWorkspaceProps>) {
  const requestedKey = pageKey ?? runtime.homePageKey ?? runtime.pages[0]?.key;
  const page = requestedKey ? runtime.pages.find((item) => item.key === requestedKey) : undefined;

  return (
    <div className="page-container app-builder-page">
      <div className="app-builder-header">
        <div className="app-builder-header__title">
          {backButton}
          <Typography.Title heading={5} style={{ margin: 0 }}>
            {runtime.appName}
          </Typography.Title>
          {preview ? <Tag color="orange">预览草稿</Tag> : <Tag color="blue">运行版本 v{runtime.version}</Tag>}
        </div>
        {headerActions && <div className="app-builder-header__actions">{headerActions}</div>}
      </div>
      {preview && (
        <Banner
          type="warning"
          closeIcon={null}
          description={
            previewRole
              ? `当前以角色「${previewRole}」模拟只读预览：与运行端共用同一渲染与服务端权限裁剪，不切换账号、不提交或写入任何业务数据。`
              : '预览与运行共用同一套页面、菜单和表单渲染逻辑；预览模式不会提交或读取真实业务数据。'
          }
        />
      )}
      {runtime.navigation.length > 0 && (
        <nav className="app-builder-runtime-nav" aria-label="应用菜单">
          {runtime.navigation.map((item) => (
            <Button
              key={item.key}
              theme={item.pageKey === page?.key ? 'solid' : 'borderless'}
              type={item.pageKey === page?.key ? 'primary' : 'tertiary'}
              onClick={() => onOpenPage(item.pageKey)}
            >
              {item.label || item.key}
            </Button>
          ))}
        </nav>
      )}
      {!page ? (
        <Empty
          description={
            pageKey
              ? '页面不存在、未发布或当前角色无权访问'
              : '当前应用没有可访问的页面，请联系管理员配置页面与角色入口'
          }
        >
          {runtime.homePageKey && <Button onClick={() => onOpenPage(runtime.homePageKey!)}>返回应用首页</Button>}
        </Empty>
      ) : (
        <RuntimeWorkspacePageContent
          key={`${page.key}:${page.component}`}
          appId={appId}
          runtime={runtime}
          page={page}
          preview={preview}
          onOpenPage={onOpenPage}
        />
      )}
    </div>
  );
}
