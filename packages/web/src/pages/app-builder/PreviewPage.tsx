import { useNavigate } from '@tanstack/react-router';
import { Button, Empty } from '@douyinfe/semi-ui';
import { ArrowLeft, Settings2 } from 'lucide-react';
import PageLoading from '@/components/PageLoading';
import { useAppBuilderPreviewRuntime } from '@/hooks/queries/app-builder';
import { usePageParams } from '@/lib/page-route-context';
import { runtimeNavigationSearch } from './runtime-navigation';
import RuntimeWorkspace from './runtime-workspace';
import './app-builder.css';

export default function AppBuilderPreviewPage() {
  const params = usePageParams<{ appId: string; pageKey?: string }>();
  const appId = Number(params.appId);
  const pageKey = params.pageKey || undefined;
  const navigate = useNavigate();
  const previewQuery = useAppBuilderPreviewRuntime(Number.isInteger(appId) && appId > 0 ? appId : undefined);

  if (previewQuery.isLoading) {
    return (
      <div className="page-container">
        <PageLoading inline />
      </div>
    );
  }

  const runtime = previewQuery.data;
  if (previewQuery.isError || !runtime) {
    return (
      <div className="page-container app-builder-page">
        <Empty description="草稿定义未通过校验或无法加载预览，请先在设计中完成预检" />
        <div className="app-builder-inline-actions">
          <Button
            theme="borderless"
            icon={<ArrowLeft size={14} />}
            onClick={() => void navigate({ to: '/app-builder/$appId', params: { appId: String(appId) } })}
          >
            返回设计工作台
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
      preview
      backButton={
        <Button
          theme="borderless"
          icon={<ArrowLeft size={14} />}
          onClick={() => void navigate({ to: '/app-builder/$appId', params: { appId: String(appId) } })}
        >
          返回设计工作台
        </Button>
      }
      headerActions={
        <Button
          icon={<Settings2 size={14} />}
          onClick={() => void navigate({ to: '/app-builder/$appId', params: { appId: String(appId) } })}
        >
          继续设计
        </Button>
      }
      onOpenPage={(nextPageKey, navigation) => {
        void navigate({
          to: '/app-builder/$appId/preview/$pageKey',
          params: { appId: String(appId), pageKey: nextPageKey },
          search: runtimeNavigationSearch(navigation),
        });
      }}
    />
  );
}
