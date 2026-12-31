import { useNavigate } from '@tanstack/react-router';
import { Button, Empty } from '@douyinfe/semi-ui';
import { ArrowLeft, Settings2 } from 'lucide-react';
import PageLoading from '@/components/PageLoading';
import { usePermission } from '@/hooks/usePermission';
import { useAppBuilderRuntime } from '@/hooks/queries/app-builder';
import { usePageParams } from '@/lib/page-route-context';
import { runtimeNavigationSearch } from './runtime-navigation';
import RuntimeWorkspace from './runtime-workspace';
import './app-builder.css';

export default function AppBuilderRuntimePage() {
  const params = usePageParams<{ appId: string; pageKey?: string }>();
  const appId = Number(params.appId);
  const pageKey = params.pageKey || undefined;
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

  return (
    <RuntimeWorkspace
      appId={appId}
      runtime={runtime}
      pageKey={pageKey}
      backButton={
        <Button theme="borderless" icon={<ArrowLeft size={14} />} onClick={() => void navigate({ to: backTo })}>
          {backLabel}
        </Button>
      }
      headerActions={
        canDesign ? (
          <Button
            icon={<Settings2 size={14} />}
            onClick={() => void navigate({ to: '/app-builder/$appId', params: { appId: String(appId) } })}
          >
            设计工作台
          </Button>
        ) : undefined
      }
      onOpenPage={(nextPageKey, navigation) => {
        void navigate({
          to: '/app-builder/$appId/runtime/$pageKey',
          params: { appId: String(appId), pageKey: nextPageKey },
          search: runtimeNavigationSearch(navigation),
        });
      }}
    />
  );
}
