import { useEffect, useState } from 'react';
import { Banner, Input, Select, TextArea, Toast, Typography } from '@douyinfe/semi-ui';
import AppModal from '@/components/AppModal';
import { ModalFooter } from '@/components/ModalFooter';
import {
  useAppBuilderWorkflowOptions,
  useImportAppBuilderPackage,
  usePreviewAppBuilderPackageUpgrade,
  useStageAppBuilderPackageUpgrade,
} from '@/hooks/queries/app-builder';
import {
  appBuilderKeySchema,
  appBuilderLabelSchema,
  type AppBuilderApp,
  type AppBuilderPackageUpgradePreview,
} from '@zenith/shared/app-builder';
import { parseAppBuilderPackageText } from './definition-utils';
import { MigrationSteps } from './migration-editor';

export interface ImportPackageModalProps {
  readonly visible: boolean;
  readonly onCancel: () => void;
  readonly onImported: (app: AppBuilderApp) => void;
  readonly target?: AppBuilderApp;
}

export default function ImportPackageModal({
  visible,
  onCancel,
  onImported,
  target,
}: Readonly<ImportPackageModalProps>) {
  const importPackage = useImportAppBuilderPackage();
  const previewUpgrade = usePreviewAppBuilderPackageUpgrade();
  const stageUpgrade = useStageAppBuilderPackageUpgrade();
  const [preview, setPreview] = useState<AppBuilderPackageUpgradePreview>();
  const { data: workflows = [] } = useAppBuilderWorkflowOptions();
  const [text, setText] = useState('');
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [targetRoles, setTargetRoles] = useState<Record<string, string>>({});
  const [workflowBindings, setWorkflowBindings] = useState<Record<string, number>>({});
  const parsedPackage = parseAppBuilderPackageText(text);
  const sourceRoles = parsedPackage.ok
    ? [
        ...new Set(
          parsedPackage.data.definition.models.flatMap((model) => model.policies.map((policy) => policy.role)),
        ),
      ].sort()
    : [];
  const sourceWorkflows = parsedPackage.ok
    ? [
        ...new Set(
          parsedPackage.data.definition.models.flatMap((model) =>
            model.actions.flatMap((action) =>
              action.workflowDefinitionId === undefined ? [] : [action.workflowDefinitionId],
            ),
          ),
        ),
      ]
    : [];

  useEffect(() => {
    if (!visible) return;
    setText('');
    setKey('');
    setName('');
    setError(undefined);
    setTargetRoles({});
    setWorkflowBindings({});
    setPreview(undefined);
  }, [visible]);

  const handleTextChange = (value: string) => {
    setText(value);
    setTargetRoles({});
    setWorkflowBindings({});
    setPreview(undefined);
    if (!value.trim()) {
      setError(undefined);
      return;
    }
    const parsed = parseAppBuilderPackageText(value);
    if (parsed.ok) {
      setError(undefined);
      setKey(parsed.data.key);
      setName(parsed.data.name);
    } else {
      setError(parsed.message);
    }
  };

  const handleImport = async () => {
    const parsed = parseAppBuilderPackageText(text);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    const keyResult = appBuilderKeySchema.safeParse(key.trim());
    if (!keyResult.success) {
      setError('应用键格式不正确：需小写字母开头，仅包含小写字母、数字和下划线');
      return;
    }
    const nameResult = appBuilderLabelSchema.safeParse(name.trim());
    if (!nameResult.success) {
      setError('应用名称不能为空且不超过 100 个字符');
      return;
    }
    setError(undefined);
    const roleBindings = Object.fromEntries(sourceRoles.map((role) => [role, targetRoles[role]?.trim() || role]));
    if (!Object.values(roleBindings).every((role) => appBuilderKeySchema.safeParse(role).success)) {
      setError('目标角色键须以小写字母开头，仅包含小写字母、数字和下划线');
      return;
    }
    try {
      if (sourceWorkflows.some((id) => !workflowBindings[String(id)])) {
        setError('请为应用包中的每个工作流选择目标流程');
        return;
      }
      const bindings = { package: parsed.data, roleBindings, workflowBindings };
      if (target && !preview) {
        const result = await previewUpgrade.mutateAsync({ params: { id: target.id }, body: bindings });
        setPreview(result);
        return;
      }
      const saved =
        target && preview
          ? await stageUpgrade.mutateAsync({
              params: { id: target.id },
              body: {
                ...bindings,
                expectedRevision: preview.expectedRevision,
                fingerprint: preview.fingerprint,
              },
            })
          : await importPackage.mutateAsync({
              body: {
                key: keyResult.data,
                name: nameResult.data,
                ...bindings,
              },
            });
      Toast.success(target ? '升级草稿已保存，请在目标应用确认发布' : '应用包导入成功');
      onImported(saved);
    } catch {
      if (target) setPreview(undefined);
      // 请求层已显示错误提示，保留弹窗供用户修正
    }
  };

  return (
    <AppModal
      title={target ? `升级「${target.name}」` : '导入应用包'}
      visible={visible}
      onCancel={onCancel}
      closeOnEsc
      width={720}
      footer={
        <ModalFooter
          onCancel={onCancel}
          onOk={handleImport}
          okText={target ? (preview ? '写入升级草稿' : '预检升级') : '导入'}
          loading={importPackage.isPending || previewUpgrade.isPending || stageUpgrade.isPending}
          disabled={!text.trim()}
        />
      }
    >
      <div className="app-builder-model-section">
        <Typography.Text type="tertiary" size="small">
          {target
            ? '粘贴来源环境导出的正式发布包，预检后可写入目标应用草稿。'
            : '粘贴从「导出应用包」得到的 JSON，应用键与名称可在导入前调整。'}
        </Typography.Text>
        <TextArea
          value={text}
          placeholder='粘贴应用包 JSON，例如 {"format":"zenith-app-builder","version":1,...}'
          autosize={{ minRows: 10, maxRows: 18 }}
          onChange={handleTextChange}
        />
        {error && <Banner type="danger" description={error} closeIcon={null} />}
        {!target && (
          <div className="app-builder-row">
            <div>
              <Typography.Text size="small" type="tertiary">
                应用键
              </Typography.Text>
              <Input value={key} placeholder="小写字母开头，如 device_ledger" onChange={setKey} />
            </div>
            <div>
              <Typography.Text size="small" type="tertiary">
                应用名称
              </Typography.Text>
              <Input value={name} placeholder="应用显示名称" onChange={setName} />
            </div>
          </div>
        )}
        {sourceRoles.length > 0 && (
          <div className="app-builder-model-section">
            <Typography.Text strong>目标环境角色</Typography.Text>
            {sourceRoles.map((role) => (
              <div key={role} className="app-builder-row">
                <Typography.Text code>{role}</Typography.Text>
                <Input
                  aria-label={`目标角色 ${role}`}
                  value={targetRoles[role] ?? role}
                  onChange={(value) => {
                    setPreview(undefined);
                    setTargetRoles((current) => ({ ...current, [role]: value }));
                  }}
                />
              </div>
            ))}
          </div>
        )}
        {sourceWorkflows.length > 0 && (
          <div className="app-builder-model-section">
            <Typography.Text strong>目标环境工作流</Typography.Text>
            {sourceWorkflows.map((id) => (
              <div key={id} className="app-builder-row">
                <Typography.Text>来源工作流 #{id}</Typography.Text>
                <Select
                  aria-label={`目标工作流 ${id}`}
                  filter
                  value={workflowBindings[String(id)]}
                  optionList={workflows.map(({ id: value, name: label }) => ({ value, label }))}
                  onChange={(value) => {
                    setPreview(undefined);
                    if (typeof value === 'number') setWorkflowBindings((current) => ({ ...current, [id]: value }));
                  }}
                />
              </div>
            ))}
          </div>
        )}
        {preview && (
          <div className="app-builder-model-section">
            <Typography.Text strong>
              来源 {preview.delivery.sourceKey} v{preview.delivery.sourceVersion} → 当前目标 v{preview.targetVersion}
            </Typography.Text>
            {preview.validation.ok ? (
              <Banner type="success" description="目标绑定与结构预检通过" closeIcon={null} />
            ) : (
              <Banner
                type="warning"
                description={
                  <ul>
                    {preview.validation.issues.map((issue) => (
                      <li key={`${issue.path}.${issue.code}`}>{issue.message}</li>
                    ))}
                  </ul>
                }
                closeIcon={null}
              />
            )}
            {preview.validation.migration && <MigrationSteps plan={preview.validation.migration} />}
          </div>
        )}
      </div>
    </AppModal>
  );
}
