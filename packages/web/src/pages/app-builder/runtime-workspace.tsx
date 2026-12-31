import type { ReactNode } from 'react';
import { Banner, Button, Empty, Tag, Typography } from '@douyinfe/semi-ui';
import type { AppBuilderRuntime } from '@zenith/shared/app-builder';
import { optionalNumberField, usePageSearch } from '@/lib/page-search';
import RuntimeDetailPage from './runtime-detail-page';
import RuntimeFormPage from './runtime-form-page';
import RuntimeListPage from './runtime-list-page';

const RUNTIME_PAGE_SEARCH = {
  recordId: optionalNumberField({ integer: true, positive: true }),
};

export interface RuntimeWorkspaceProps {
  readonly appId: number;
  readonly runtime: AppBuilderRuntime;
  readonly pageKey?: string;
  readonly preview?: boolean;
  readonly backButton?: ReactNode;
  readonly headerActions?: ReactNode;
  readonly onOpenPage: (pageKey: string, recordId?: number) => void;
}

export default function RuntimeWorkspace({
  appId,
  runtime,
  pageKey,
  preview = false,
  backButton,
  headerActions,
  onOpenPage,
}: Readonly<RuntimeWorkspaceProps>) {
  const { values } = usePageSearch(RUNTIME_PAGE_SEARCH);
  const requestedKey = pageKey ?? runtime.homePageKey ?? runtime.pages[0]?.key;
  const page = requestedKey ? runtime.pages.find((item) => item.key === requestedKey) : undefined;
  const handleOpenPage = (nextPageKey: string, recordId?: number) => {
    onOpenPage(nextPageKey, recordId);
  };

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
          description="预览与运行共用同一套页面、菜单和表单渲染逻辑；预览模式不会提交业务数据。"
        />
      )}
      {runtime.navigation.length > 0 && (
        <nav className="app-builder-runtime-nav" aria-label="应用菜单">
          {runtime.navigation.map((item) => (
            <Button
              key={item.key}
              theme={item.pageKey === page?.key ? 'solid' : 'borderless'}
              type={item.pageKey === page?.key ? 'primary' : 'tertiary'}
              onClick={() => handleOpenPage(item.pageKey)}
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
          {runtime.homePageKey && <Button onClick={() => handleOpenPage(runtime.homePageKey!)}>返回应用首页</Button>}
        </Empty>
      ) : page.component === 'list' ? (
        <RuntimeListPage
          key={`${page.key}:list`}
          appId={appId}
          runtime={runtime}
          page={page}
          preview={preview}
          onOpenPage={handleOpenPage}
        />
      ) : page.component === 'detail' ? (
        <RuntimeDetailPage
          key={`${page.key}:detail`}
          appId={appId}
          runtime={runtime}
          page={page}
          preview={preview}
          recordId={values.recordId}
        />
      ) : (
        <RuntimeFormPage
          key={`${page.key}:form`}
          appId={appId}
          runtime={runtime}
          page={page}
          preview={preview}
          recordId={values.recordId}
        />
      )}
    </div>
  );
}
