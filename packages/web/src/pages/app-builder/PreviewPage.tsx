import { useMemo } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Button, Empty, Select } from '@douyinfe/semi-ui';
import { ArrowLeft, Settings2 } from 'lucide-react';
import PageLoading from '@/components/PageLoading';
import { useAppBuilderApp, useAppBuilderPreviewRuntime, useAppBuilderRoleOptions } from '@/hooks/queries/app-builder';
import { usePageParams } from '@/lib/page-route-context';
import { optionalStringField, usePageSearchValue } from '@/lib/page-search';
import { collectAppBuilderRoles } from '@zenith/shared/app-builder';
import { runtimeNavigationSearch } from './runtime-navigation';
import RuntimeWorkspace from './runtime-workspace';
import './app-builder.css';

const previewRoleField = optionalStringField();

export default function AppBuilderPreviewPage() {
  const params = usePageParams<{ appId: string; pageKey?: string }>();
  const appId = Number(params.appId);
  const pageKey = params.pageKey || undefined;
  const navigate = useNavigate();
  const [requestedRole, setRequestedRole] = usePageSearchValue<string | undefined>('role', previewRoleField, {
    replace: true,
  });
  const appQuery = useAppBuilderApp(Number.isInteger(appId) && appId > 0 ? appId : undefined);
  const roleOptionsQuery = useAppBuilderRoleOptions();
  const appRoles = useMemo(() => (appQuery.data ? collectAppBuilderRoles(appQuery.data.draft) : []), [appQuery.data]);
  const effectiveRole = requestedRole && appRoles.includes(requestedRole) ? requestedRole : undefined;
  const previewQuery = useAppBuilderPreviewRuntime(
    Number.isInteger(appId) && appId > 0 ? appId : undefined,
    effectiveRole,
  );
  const roleName = (code: string) => roleOptionsQuery.data?.find((role) => role.code === code)?.name ?? code;
  const roleSelectOptions = appRoles.map((role) => ({
    value: role,
    label: `${roleName(role)}（${role}）`,
  }));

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
      previewRole={effectiveRole ? `${roleName(effectiveRole)}（${effectiveRole}）` : undefined}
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
        <>
          <Select
            aria-label="预览角色"
            placeholder="以当前账号预览"
            showClear
            filter
            style={{ width: 220 }}
            value={effectiveRole}
            optionList={roleSelectOptions}
            onChange={(value) => {
              setRequestedRole(typeof value === 'string' ? value : undefined);
            }}
          />
          <Button
            icon={<Settings2 size={14} />}
            onClick={() => void navigate({ to: '/app-builder/$appId', params: { appId: String(appId) } })}
          >
            继续设计
          </Button>
        </>
      }
      onOpenPage={(nextPageKey, navigation) => {
        const search = runtimeNavigationSearch(navigation);
        void navigate({
          to: '/app-builder/$appId/preview/$pageKey',
          params: { appId: String(appId), pageKey: nextPageKey },
          search: effectiveRole ? { ...search, role: effectiveRole } : search,
        });
      }}
    />
  );
}
