import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Banner, Button, Input, Select, TextArea, Toast, Typography } from '@douyinfe/semi-ui';
import { Upload } from 'lucide-react';
import AppModal from '@/components/AppModal';
import { ModalFooter } from '@/components/ModalFooter';
import {
  useAppBuilderRoleOptions,
  useAppBuilderWorkflowOptions,
  useImportAppBuilderPackage,
  usePreviewAppBuilderPackageUpgrade,
  useStageAppBuilderPackageUpgrade,
} from '@/hooks/queries/app-builder';
import {
  appBuilderKeySchema,
  appBuilderLabelSchema,
  collectAppBuilderRoles,
  type AppBuilderApp,
  type AppBuilderPackageUpgradePreview,
} from '@zenith/shared/app-builder';
import { parseAppBuilderPackageText } from './package-utils';
import { MigrationSteps } from './migration-editor';

export interface ImportPackageModalProps {
  readonly visible: boolean;
  readonly onCancel: () => void;
  readonly onImported: (app: AppBuilderApp) => void;
  readonly target?: AppBuilderApp;
}

function packageContentSummary(definition: {
  models: readonly { actions: readonly unknown[]; views: readonly unknown[] }[];
  forms: readonly unknown[];
  pages: readonly { relatedLists?: readonly unknown[]; workbench?: { widgets: readonly unknown[] } }[];
  navigation: readonly unknown[];
}): string {
  const actions = definition.models.reduce((total, model) => total + model.actions.length, 0);
  const relatedLists = definition.pages.reduce((total, page) => total + (page.relatedLists?.length ?? 0), 0);
  const workbenchWidgets = definition.pages.reduce((total, page) => total + (page.workbench?.widgets.length ?? 0), 0);
  return `包含 ${definition.models.length} 个模型、${actions} 个动作、${definition.forms.length} 个表单、${definition.pages.length} 个页面、${relatedLists} 个关联列表、${workbenchWidgets} 个工作台组件、${definition.navigation.length} 个菜单`;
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
  const { data: workflows = [], isError: workflowsError } = useAppBuilderWorkflowOptions();
  const { data: roleOptions = [], isError: rolesError, isLoading: rolesLoading } = useAppBuilderRoleOptions();
  const [text, setText] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [targetRoles, setTargetRoles] = useState<Record<string, string>>({});
  const [workflowBindings, setWorkflowBindings] = useState<Record<string, number>>({});
  const parsedPackage = parseAppBuilderPackageText(text);
  const sourceRoles = parsedPackage.ok ? collectAppBuilderRoles(parsedPackage.data.definition) : [];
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
  const availableRoleCodes = new Set(roleOptions.map((role) => role.code));
  const effectiveRoleBindings = Object.fromEntries(
    sourceRoles.map((role) => [role, targetRoles[role] ?? (availableRoleCodes.has(role) ? role : '')]),
  );
  const missingRoles = sourceRoles.filter((role) => !effectiveRoleBindings[role]);
  const missingWorkflows = sourceWorkflows.filter((id) => !workflowBindings[String(id)]);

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

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    try {
      handleTextChange(await file.text());
    } catch {
      handleTextChange('');
      setError('无法读取应用包文件，请重新选择。');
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
    if (rolesError) {
      setError('无法读取当前租户角色目录，请确认已进入租户视角后重试');
      return;
    }
    if (missingRoles.length > 0) {
      setError(
        `目标租户角色目录中找不到映射：${missingRoles.join('、')}。请为每个来源角色选择目标应用角色（不能使用平台角色代替）`,
      );
      return;
    }
    if (sourceWorkflows.length > 0 && workflowsError) {
      setError('无法读取当前租户已发布工作流，请稍后重试');
      return;
    }
    if (missingWorkflows.length > 0) {
      setError(
        `请为应用包中的每个工作流选择目标已发布流程（缺少：${missingWorkflows.map((id) => `#${id}`).join('、')}）`,
      );
      return;
    }
    const roleBindings = effectiveRoleBindings;
    if (!Object.values(roleBindings).every((role) => appBuilderKeySchema.safeParse(role).success)) {
      setError('目标角色键须以小写字母开头，仅包含小写字母、数字和下划线');
      return;
    }
    setError(undefined);
    try {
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

  const emptyWorkflows = sourceWorkflows.length > 0 && !workflowsError && workflows.length === 0;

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
          disabled={!text.trim() || rolesLoading}
        />
      }
    >
      <div className="app-builder-model-section">
        <Typography.Text type="tertiary" size="small">
          {target
            ? '选择或粘贴来源环境导出的 V2 应用包。预检通过后可写入目标应用草稿，目标业务记录会保留。'
            : '选择或粘贴导出的 V2 应用包。可调整应用键与名称，导入内容为应用定义。'}
        </Typography.Text>
        <div className="app-builder-inline-actions">
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(event) => void handleFileChange(event)}
          />
          <Button icon={<Upload size={14} />} onClick={() => fileInput.current?.click()}>
            选择 JSON 文件
          </Button>
        </div>
        <TextArea
          value={text}
          placeholder='粘贴应用包 JSON，例如 {"format":"zenith-app-builder","version":2,...}'
          autosize={{ minRows: 10, maxRows: 18 }}
          onChange={handleTextChange}
        />
        {error && <Banner type="danger" description={error} closeIcon={null} />}
        {parsedPackage.ok && (
          <Typography.Text type="tertiary" size="small">
            来源 {parsedPackage.data.key} v{parsedPackage.data.release.version} ·{' '}
            {packageContentSummary(parsedPackage.data.definition)}
          </Typography.Text>
        )}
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
        {rolesError && (
          <Banner
            type="warning"
            closeIcon={null}
            description="无法读取目标租户角色目录，请确认当前处于租户视角；平台角色不能映射到租户应用。"
          />
        )}
        {sourceRoles.length > 0 && (
          <div className="app-builder-model-section">
            <Typography.Text strong>目标应用角色映射</Typography.Text>
            <Typography.Text type="tertiary" size="small">
              来源角色必须显式映射到当前租户角色目录中的启用角色；找不到同名角色时会提示，不会回退到平台角色。
            </Typography.Text>
            {sourceRoles.map((role) => {
              const mapped = effectiveRoleBindings[role];
              return (
                <div key={role} className="app-builder-row">
                  <Typography.Text code>{role}</Typography.Text>
                  <Select
                    aria-label={`目标角色 ${role}`}
                    filter
                    showClear
                    placeholder={availableRoleCodes.has(role) ? `同名角色 ${role} 或选择其他角色` : '请选择目标角色'}
                    value={mapped || undefined}
                    loading={rolesLoading}
                    optionList={roleOptions.map((option) => ({
                      value: option.code,
                      label: `${option.name}（${option.code}）`,
                    }))}
                    onChange={(value) => {
                      setPreview(undefined);
                      setTargetRoles((current) => ({
                        ...current,
                        [role]: typeof value === 'string' ? value : '',
                      }));
                    }}
                  />
                </div>
              );
            })}
            {missingRoles.length > 0 && (
              <Banner
                type="warning"
                closeIcon={null}
                description={`目标租户角色目录中找不到映射：${missingRoles.join('、')}`}
              />
            )}
          </div>
        )}
        {sourceWorkflows.length > 0 && (
          <div className="app-builder-model-section">
            <Typography.Text strong>目标已发布工作流映射</Typography.Text>
            {emptyWorkflows ? (
              <Banner
                type="warning"
                closeIcon={null}
                description="当前租户没有可绑定的已发布业务系统主导工作流，请先在流程设计器创建并发布包含 AppBuilderApprovalView 的流程。"
              />
            ) : null}
            {workflowsError && <Banner type="warning" closeIcon={null} description="目标租户工作流目录加载失败" />}
            {sourceWorkflows.map((id) => (
              <div key={id} className="app-builder-row">
                <Typography.Text>来源工作流 #{id}</Typography.Text>
                <Select
                  aria-label={`目标工作流 ${id}`}
                  filter
                  value={workflowBindings[String(id)]}
                  placeholder="请选择目标已发布工作流"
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
              <Banner type="success" description="目标绑定、角色 / 工作流映射与结构预检通过" closeIcon={null} />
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
