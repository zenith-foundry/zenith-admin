import { createElement, useEffect, useMemo, useRef, useState } from 'react';
import { getRouteApi, useNavigate } from '@tanstack/react-router';
import { Button, Empty, Modal, TabPane, Tabs, Tag, Toast, Tooltip, Typography } from '@douyinfe/semi-ui';
import { ArrowLeft, CheckCircle2, Eye, Play, Rocket, Save } from 'lucide-react';
import PageLoading from '@/components/PageLoading';
import { ExclusiveHotkeyScope } from '@/components/ExclusiveHotkeyScope';
import { usePermission } from '@/hooks/usePermission';
import { useUrlTabState } from '@/hooks/useUrlTabState';
import {
  useAppBuilderApp,
  useSubmitAppBuilderPublication,
  useSaveAppBuilderDraft,
  useValidateAppBuilderApp,
} from '@/hooks/queries/app-builder';
import type {
  AppBuilderApp,
  AppBuilderBackfill,
  AppBuilderDefinition,
  AppBuilderValidationResult,
} from '@zenith/shared/app-builder';
import { ModelsEditor } from './model-editor';
import { ViewsEditor } from './view-editor';
import { PoliciesEditor } from './policy-editor';
import { ActionsEditor } from './action-editor';
import { FormsEditor } from './form-editor';
import { PagesEditor } from './page-editor';
import { NavigationEditor } from './navigation-editor';
import DefinitionPreview from './definition-preview';
import ReleasesPanel from './releases-panel';
import ChangesPanel from './changes-panel';
import AuditPanel from './audit-panel';
import MigrationEditor, { MigrationSteps } from './migration-editor';
import PublicationTasksPanel from './publication-tasks-panel';
import { cloneDefinition, validateDefinitionLocal } from './definition-utils';
import './app-builder.css';

const designerRoute = getRouteApi('/protected/admin-shell/app-builder/$appId');

const DESIGNER_TABS = [
  'models',
  'views',
  'policies',
  'actions',
  'forms',
  'pages',
  'publish',
  'changes',
  'audit',
] as const;
type DesignerTab = (typeof DESIGNER_TABS)[number];

interface ServerValidationState {
  readonly checked: boolean;
  readonly result?: AppBuilderValidationResult;
}

export default function AppBuilderDesignerPage() {
  const { appId: appIdParam } = designerRoute.useParams();
  const appId = Number(appIdParam);
  const navigate = useNavigate();
  const { hasPermission } = usePermission();
  const canUseRuntime = hasPermission('app-builder:runtime:access');
  const canReadAudit = hasPermission('app-builder:audit:read');
  const appQuery = useAppBuilderApp(Number.isInteger(appId) && appId > 0 ? appId : undefined);
  const app = appQuery.data;

  const saveDraft = useSaveAppBuilderDraft();
  const validateApp = useValidateAppBuilderApp();
  const publishApp = useSubmitAppBuilderPublication();

  const [activeTab, setActiveTab] = useUrlTabState<DesignerTab>(DESIGNER_TABS, 'models');
  const [definition, setDefinition] = useState<AppBuilderDefinition | null>(null);
  const [dirty, setDirty] = useState(false);
  const [serverValidation, setServerValidation] = useState<ServerValidationState>({ checked: false });
  const [migrationBackfills, setMigrationBackfills] = useState<AppBuilderBackfill[]>([]);

  const baselineRef = useRef('');
  const loadedAppIdRef = useRef<number | null>(null);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const definitionRef = useRef(definition);
  definitionRef.current = definition;

  useEffect(() => {
    if (!app) return;
    const nextJson = JSON.stringify(app.draft);
    if (loadedAppIdRef.current !== app.id) {
      loadedAppIdRef.current = app.id;
      baselineRef.current = nextJson;
      setDefinition(cloneDefinition(app.draft));
      setDirty(false);
      setMigrationBackfills([]);
      return;
    }
    if (dirtyRef.current) return;
    const current = definitionRef.current;
    if (current !== null && nextJson === baselineRef.current) return;
    baselineRef.current = nextJson;
    setDefinition(cloneDefinition(app.draft));
    setDirty(false);
  }, [app]);

  const localIssues = useMemo(() => (definition ? validateDefinitionLocal(definition) : []), [definition]);

  const applySavedApp = (saved: AppBuilderApp) => {
    baselineRef.current = JSON.stringify(saved.draft);
    setDefinition(cloneDefinition(saved.draft));
    setDirty(false);
  };

  const handleDefinitionChange = (next: AppBuilderDefinition) => {
    setDefinition(next);
    setDirty(true);
    setServerValidation({ checked: false });
  };

  const handleSaveDraft = async (): Promise<AppBuilderApp | null> => {
    if (!app || !definition) return null;
    try {
      const saved = await saveDraft.mutateAsync({
        params: { id: app.id },
        body: { expectedRevision: app.revision, draft: definition },
      });
      applySavedApp(saved);
      Toast.success('草稿已保存');
      return saved;
    } catch {
      // 请求层已统一提示乐观锁冲突或校验错误
      return null;
    }
  };

  const handleValidate = async () => {
    if (!app || !definition) return;
    try {
      const result = await validateApp.mutateAsync({
        params: { id: app.id },
        body: { definition, migrationBackfills },
      });
      setServerValidation({ checked: true, result });
      if (result.ok) Toast.success('预检通过');
      else Toast.error(`预检发现 ${result.issues.length} 个问题`);
    } catch {
      // 请求层已经处理错误提示
    }
  };

  const handlePublish = async () => {
    if (!app || !definition) return;
    let result: AppBuilderValidationResult;
    try {
      result = await validateApp.mutateAsync({ params: { id: app.id }, body: { definition, migrationBackfills } });
    } catch {
      return;
    }
    setServerValidation({ checked: true, result });
    if (!result.ok) {
      setActiveTab('publish');
      Toast.error(`预检发现 ${result.issues.length} 个问题`);
      return;
    }
    const migration = result.migration;
    const releaseKind = result.releaseKind ?? (migration ? 'structure' : 'config');
    Modal.confirm({
      title: releaseKind === 'structure' ? '确认结构发布' : '确认配置发布',
      content: createElement(
        ExclusiveHotkeyScope,
        null,
        migration ? (
          <>
            <Typography.Text>结构发布会执行以下变更。删除或替换的数据无法通过切换版本恢复。</Typography.Text>
            <MigrationSteps plan={migration} backfills={migrationBackfills} />
          </>
        ) : releaseKind === 'structure' ? (
          `本次将同步模型物理结构并发布新版本，运行时页面会立即使用新版本。当前修订号 #${app.revision}。`
        ) : (
          `本次仅包含配置变更（页面、表单、工作台、动作等），无需业务表结构迁移；发布后会生成新的配置版本并立即生效。当前修订号 #${app.revision}。`
        ),
      ),
      okText: releaseKind === 'structure' ? '确认结构发布' : '确认配置发布',
      onOk: async () => {
        try {
          let revision = app.revision;
          if (dirty) {
            const saved = await saveDraft.mutateAsync({
              params: { id: app.id },
              body: { expectedRevision: revision, draft: definition },
            });
            revision = saved.revision;
            applySavedApp(saved);
          }
          await publishApp.mutateAsync({
            params: { id: app.id },
            body: {
              kind: 'publish',
              expectedRevision: revision,
              migrationBackfills,
              migrationFingerprint: migration?.fingerprint,
            },
          });
          setMigrationBackfills([]);
          setServerValidation({ checked: false });
          setActiveTab('publish');
          Toast.success('发布任务已提交，可在发布任务中查看进度');
        } catch {
          // 请求层已提示错误
        }
      },
    });
  };

  if (!Number.isInteger(appId) || appId <= 0) {
    return (
      <div className="page-container app-builder-page">
        <Empty description="应用不存在或参数无效" />
        <div className="app-builder-inline-actions">
          <Button
            theme="borderless"
            icon={<ArrowLeft size={14} />}
            onClick={() => void navigate({ to: '/app-builder' })}
          >
            返回应用列表
          </Button>
        </div>
      </div>
    );
  }

  if (appQuery.isLoading) {
    return (
      <div className="page-container">
        <PageLoading inline />
      </div>
    );
  }

  if (appQuery.isError) {
    return (
      <div className="page-container app-builder-page">
        <Empty description="应用不存在或加载失败" />
        <div className="app-builder-inline-actions">
          <Button
            theme="borderless"
            icon={<ArrowLeft size={14} />}
            onClick={() => void navigate({ to: '/app-builder' })}
          >
            返回应用列表
          </Button>
        </div>
      </div>
    );
  }

  if (!app || definition === null) {
    return (
      <div className="page-container">
        <PageLoading inline />
      </div>
    );
  }

  const busy = saveDraft.isPending || validateApp.isPending || publishApp.isPending;
  const serverIssues = serverValidation.result?.issues;
  const visibleTab =
    (activeTab === 'changes' && !canUseRuntime) || (activeTab === 'audit' && !canReadAudit) ? 'models' : activeTab;

  return (
    <div className="page-container page-tabs-page app-builder-page">
      <div className="app-builder-header">
        <div className="app-builder-header__title">
          <Button
            theme="borderless"
            icon={<ArrowLeft size={14} />}
            onClick={() => void navigate({ to: '/app-builder' })}
          >
            应用列表
          </Button>
          <Typography.Title heading={5} style={{ margin: 0 }}>
            {app.name}
          </Typography.Title>
          <Tag>{app.key}</Tag>
          <div className="app-builder-header__meta">
            <span>修订 #{app.revision}</span>
            {app.activeVersion != null ? (
              <Tag color="blue" size="small">
                运行版本 v{app.activeVersion}
              </Tag>
            ) : (
              <Tag size="small">尚未发布</Tag>
            )}
            {dirty && (
              <Tag color="orange" size="small">
                有未保存修改
              </Tag>
            )}
          </div>
        </div>
        <div className="app-builder-header__actions">
          <Button
            icon={<Save size={14} />}
            loading={saveDraft.isPending}
            disabled={!dirty || busy}
            onClick={() => void handleSaveDraft()}
          >
            保存草稿
          </Button>
          <Button
            icon={<CheckCircle2 size={14} />}
            loading={validateApp.isPending}
            disabled={busy}
            onClick={() => void handleValidate()}
          >
            预检
          </Button>
          <Button
            type="primary"
            icon={<Rocket size={14} />}
            loading={publishApp.isPending}
            disabled={busy}
            onClick={handlePublish}
          >
            发布版本
          </Button>
          <Tooltip
            content={dirty ? '预览已保存草稿，当前有未保存修改' : '使用运行同一渲染逻辑预览草稿，不写入业务数据'}
          >
            <Button
              icon={<Eye size={14} />}
              onClick={() => {
                void navigate({
                  to: '/app-builder/$appId/preview',
                  params: { appId: String(app.id) },
                });
              }}
            >
              预览
            </Button>
          </Tooltip>
          <Tooltip
            content={
              !canUseRuntime
                ? '当前账号没有运行时访问权限'
                : app.activeVersion == null
                  ? '请先发布版本'
                  : '打开已发布版本的运行页面'
            }
          >
            <Button
              icon={<Play size={14} />}
              disabled={app.activeVersion == null || !canUseRuntime}
              onClick={() => {
                void navigate({
                  to: '/app-builder/$appId/runtime',
                  params: { appId: String(app.id) },
                });
              }}
            >
              运行页面
            </Button>
          </Tooltip>
        </div>
      </div>

      <Tabs
        collapsible="auto"
        activeKey={visibleTab}
        onChange={(key) => setActiveTab(key as DesignerTab)}
        type="line"
        lazyRender
        keepDOM={false}
      >
        <TabPane tab="模型与字段" itemKey="models">
          <ModelsEditor definition={definition} onChange={handleDefinitionChange} />
        </TabPane>
        <TabPane tab="视图与筛选" itemKey="views">
          <ViewsEditor definition={definition} onChange={handleDefinitionChange} />
        </TabPane>
        <TabPane tab="权限策略" itemKey="policies">
          <PoliciesEditor definition={definition} onChange={handleDefinitionChange} />
        </TabPane>
        <TabPane tab="业务动作" itemKey="actions">
          <ActionsEditor definition={definition} onChange={handleDefinitionChange} />
        </TabPane>
        <TabPane tab="表单设计" itemKey="forms">
          <FormsEditor definition={definition} onChange={handleDefinitionChange} />
        </TabPane>
        <TabPane tab="页面与菜单" itemKey="pages">
          <div className="app-builder-editor">
            <PagesEditor definition={definition} onChange={handleDefinitionChange} />
            <NavigationEditor definition={definition} onChange={handleDefinitionChange} />
          </div>
        </TabPane>
        <TabPane tab="预检与发布" itemKey="publish">
          <div className="app-builder-editor">
            <div className="app-builder-inline-actions">
              <Button
                icon={<CheckCircle2 size={14} />}
                loading={validateApp.isPending}
                disabled={busy}
                onClick={() => void handleValidate()}
              >
                服务端预检
              </Button>
              <Button
                icon={<Save size={14} />}
                loading={saveDraft.isPending}
                disabled={!dirty || busy}
                onClick={() => void handleSaveDraft()}
              >
                保存草稿
              </Button>
              <Button
                type="primary"
                icon={<Rocket size={14} />}
                loading={publishApp.isPending}
                disabled={busy}
                onClick={handlePublish}
              >
                发布版本
              </Button>
            </div>
            <DefinitionPreview
              definition={definition}
              localIssues={localIssues}
              serverIssues={serverIssues}
              serverValidated={serverValidation.checked}
            />
            <MigrationEditor
              definition={definition}
              backfills={migrationBackfills}
              plan={serverValidation.result?.migration}
              onChange={(next) => {
                setMigrationBackfills(next);
                setServerValidation({ checked: false });
              }}
            />
            <section className="zx-panel app-builder-editor-section">
              <h3 className="app-builder-section-title">发布任务</h3>
              <PublicationTasksPanel app={app} />
            </section>
            <section className="zx-panel app-builder-editor-section">
              <h3 className="app-builder-section-title">发布历史</h3>
              <ReleasesPanel app={app} dirty={dirty} />
            </section>
          </div>
        </TabPane>
        {canUseRuntime && (
          <TabPane tab="变更审批" itemKey="changes">
            <ChangesPanel appId={app.id} />
          </TabPane>
        )}
        {canReadAudit && (
          <TabPane tab="审计日志" itemKey="audit">
            <AuditPanel appId={app.id} />
          </TabPane>
        )}
      </Tabs>
    </div>
  );
}
