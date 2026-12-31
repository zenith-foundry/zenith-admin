import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Banner, Button, Empty, Form, Tag, Typography } from '@douyinfe/semi-ui';
import type { ColumnProps } from '@douyinfe/semi-ui/lib/es/table';
import { Copy, Upload } from 'lucide-react';
import ConfigurableTable from '@/components/ConfigurableTable';
import { EditFormModal } from '@/components/EditFormModal';
import { ListSearchToolbar } from '@/components/list-page';
import { CreateButton } from '@/components/toolbar-controls';
import { ModalFooter } from '@/components/ModalFooter';
import { createOperationColumn } from '@/components/ResponsiveTableActions';
import AppModal from '@/components/AppModal';
import { useEditModal } from '@/hooks/useEditModal';
import { useListPage } from '@/hooks/useListPage';
import { useAuth } from '@/hooks/useAuth';
import { useIsPlatformAdmin } from '@/hooks/useIsPlatformAdmin';
import TenantViewRequired from '@/components/TenantViewRequired';
import { usePermission } from '@/hooks/usePermission';
import {
  createAppBody,
  fetchAppBuilderPackage,
  useAppBuilderApps,
  useCreateAppBuilderApp,
} from '@/hooks/queries/app-builder';
import { copyTextWithToast } from '@/utils/clipboard';
import { downloadBlob } from '@/utils/download';
import { copyableNoColumn, createdAtColumn, updatedAtColumn } from '@/utils/table-columns';
import { appBuilderContract, type AppBuilderApp } from '@zenith/shared/app-builder';
import ImportPackageModal from './import-package-modal';
import './app-builder.css';

interface CreateAppFormValues {
  key: string;
  name: string;
}

export default function AppBuilderPage() {
  const isPlatformAdmin = useIsPlatformAdmin();
  const { user } = useAuth();
  if (isPlatformAdmin && user?.viewingTenantId == null) {
    return <TenantViewRequired description="应用定义与数据按租户隔离。请选择要搭建、导入或升级应用的租户。" />;
  }
  return <AppBuilderPageContent />;
}

function AppBuilderPageContent() {
  const navigate = useNavigate();
  const { hasPermission } = usePermission();
  const canDesign = hasPermission('app-builder:design:manage');
  const [importVisible, setImportVisible] = useState(false);
  const [upgradeTarget, setUpgradeTarget] = useState<AppBuilderApp>();
  const [exportingId, setExportingId] = useState<number | null>(null);
  const [exportView, setExportView] = useState<{ appName: string; packageText: string } | null>(null);

  const page = useListPage({
    urlKey: 'list',
    contract: appBuilderContract,
    useList: useAppBuilderApps,
    enabled: canDesign,
  });

  const createApp = useCreateAppBuilderApp();
  const modal = useEditModal<AppBuilderApp, CreateAppFormValues, CreateAppFormValues>({
    entityName: '应用',
    save: {
      isPending: createApp.isPending,
      mutateAsync: ({ values }) => createApp.mutateAsync({ body: createAppBody(values) }),
    },
    defaults: { key: '', name: '' },
    labelWidth: 90,
    onSaved: (saved) => {
      void navigate({ to: '/app-builder/$appId', params: { appId: String(saved.id) } });
    },
  });

  const handleExportPackage = async (record: AppBuilderApp) => {
    setExportingId(record.id);
    try {
      const pkg = await fetchAppBuilderPackage(record.id);
      setExportView({ appName: pkg.name, packageText: JSON.stringify(pkg, null, 2) });
    } catch {
      // 请求层已经处理错误提示
    } finally {
      setExportingId(null);
    }
  };

  const columns: ColumnProps<AppBuilderApp>[] = [
    {
      title: '应用名称',
      dataIndex: 'name',
      minWidth: 200,
      render: (_value, record) => (
        <span>
          {record.name}{' '}
          {record.activeVersion != null ? (
            <Tag size="small" color="blue">
              v{record.activeVersion}
            </Tag>
          ) : (
            <Tag size="small">未发布</Tag>
          )}
        </span>
      ),
    },
    copyableNoColumn<AppBuilderApp>('应用键', 'key', { width: 180 }),
    {
      title: '当前修订号',
      dataIndex: 'revision',
      width: 110,
      render: (value: number) => `#${value}`,
    },
    updatedAtColumn,
    createdAtColumn,
    createOperationColumn<AppBuilderApp>({
      width: 210,
      desktopInlineKeys: ['design', 'runtime'],
      actions: (record) => [
        {
          key: 'design',
          label: '设计',
          onClick: () => {
            void navigate({ to: '/app-builder/$appId', params: { appId: String(record.id) } });
          },
        },
        {
          key: 'runtime',
          label: '运行',
          disabled: record.activeVersion == null,
          disabledReason: '发布版本后才能打开运行页面',
          onClick: () => {
            void navigate({
              to: '/app-builder/$appId/runtime',
              params: { appId: String(record.id) },
            });
          },
        },
        {
          key: 'export',
          label: '导出包',
          disabled: record.activeVersion == null,
          disabledReason: '发布版本后才能导出应用包',
          loading: exportingId === record.id,
          onClick: () => void handleExportPackage(record),
        },
        {
          key: 'upgrade',
          label: '应用包升级',
          hidden: record.activeVersion == null,
          onClick: () => {
            setUpgradeTarget(record);
            setImportVisible(true);
          },
        },
      ],
    }),
  ];

  if (!canDesign) {
    return (
      <div className="page-container app-builder-page">
        <Empty description="当前账号无权访问应用搭建工作台" />
      </div>
    );
  }

  return (
    <div className="page-container app-builder-page">
      {page.listQuery.isError && <Banner type="danger" description="应用列表加载失败，请稍后重试" closeIcon={null} />}
      <ListSearchToolbar
        page={page}
        filters={['search']}
        create={<CreateButton permission="app-builder:design:manage" onClick={modal.openCreate} />}
        actions={
          <Button
            theme="light"
            icon={<Upload size={14} />}
            onClick={() => {
              setUpgradeTarget(undefined);
              setImportVisible(true);
            }}
          >
            导入应用包
          </Button>
        }
      />

      <ConfigurableTable<AppBuilderApp>
        columns={columns}
        {...page.tableProps}
        empty={<Empty description="还没有应用，点击「新增」创建第一个应用" />}
      />

      <EditFormModal modal={modal} width={480}>
        <Form.Input
          field="key"
          label="应用键"
          placeholder="小写字母开头，如 device_ledger"
          rules={[
            { required: true, message: '请输入应用键' },
            {
              pattern: /^[a-z][a-z0-9_]{0,31}$/,
              message: '需以小写字母开头，仅包含小写字母、数字和下划线，最多 32 位',
            },
          ]}
        />
        <Form.Input
          field="name"
          label="应用名称"
          placeholder="如 设备台账"
          maxLength={100}
          rules={[{ required: true, message: '请输入应用名称' }]}
        />
      </EditFormModal>

      <ImportPackageModal
        visible={importVisible}
        target={upgradeTarget}
        onCancel={() => setImportVisible(false)}
        onImported={(app) => {
          setImportVisible(false);
          void navigate({ to: '/app-builder/$appId', params: { appId: String(app.id) } });
        }}
      />

      <AppModal
        title="导出应用包"
        visible={exportView !== null}
        onCancel={() => setExportView(null)}
        closeOnEsc
        width={760}
        footer={
          <ModalFooter
            onCancel={() => setExportView(null)}
            onOk={() => {
              if (!exportView) return;
              downloadBlob(
                new Blob([exportView.packageText], { type: 'application/json' }),
                `${exportView.appName || 'app-builder-package'}.json`,
              );
            }}
            okText="下载 JSON"
            extra={
              exportView ? (
                <Button icon={<Copy size={14} />} onClick={() => void copyTextWithToast(exportView.packageText)}>
                  复制 JSON
                </Button>
              ) : null
            }
          />
        }
      >
        <div className="app-builder-model-section">
          <Typography.Text type="tertiary" size="small">
            应用包 V2 包含当前生效版本的完整定义（导航、页面、表单、关联列表、动作与工作台），可在目标租户的「导入应用包
            / 应用包升级」中显式映射角色与工作流后复用，不会携带业务记录。
          </Typography.Text>
          <pre className="app-builder-json-preview">{exportView?.packageText ?? ''}</pre>
        </div>
      </AppModal>
    </div>
  );
}
