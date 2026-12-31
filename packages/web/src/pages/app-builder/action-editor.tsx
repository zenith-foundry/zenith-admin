import { Empty, Input, Select, Space, Switch, Typography } from '@douyinfe/semi-ui';
import { enumValueOf } from '@zenith/shared/core';
import {
  APP_BUILDER_ACTION_KINDS,
  type AppBuilderAction,
  type AppBuilderActionKind,
  type AppBuilderDefinition,
  type AppBuilderModel,
} from '@zenith/shared/app-builder';
import { ACTION_KIND_OPTIONS, createStarterAction, withModel } from './definition-utils';
import {
  EditorField,
  EditorModelSection,
  EditorRemoveButton,
  asStringArray,
  confirmRemove,
  fieldOptions,
} from './editor-shared';
import { useAppBuilderWorkflowOptions } from '@/hooks/queries/app-builder';

function ActionRow({
  model,
  action,
  onUpdate,
  onRemove,
  workflows,
}: Readonly<{
  model: AppBuilderModel;
  action: AppBuilderAction;
  onUpdate: (updater: (action: AppBuilderAction) => AppBuilderAction) => void;
  onRemove: () => void;
  workflows: { id: number; name: string }[];
}>) {
  return (
    <div className="app-builder-edit-row">
      <div className="app-builder-edit-grid app-builder-edit-grid--actions">
        <EditorField label="动作标识">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={action.key}
              placeholder="如 approve_device"
              onChange={(value) => onUpdate((current) => ({ ...current, key: value.trim() }))}
            />
          )}
        </EditorField>
        <EditorField label="动作名称">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={action.label}
              placeholder="如 启用设备"
              onChange={(value) => onUpdate((current) => ({ ...current, label: value }))}
            />
          )}
        </EditorField>
        <EditorField label="动作类型">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              value={action.kind}
              optionList={ACTION_KIND_OPTIONS}
              onChange={(value) => {
                const kind = enumValueOf(APP_BUILDER_ACTION_KINDS, value) as AppBuilderActionKind | undefined;
                if (kind) {
                  onUpdate((current) => ({
                    ...current,
                    kind,
                    fields: kind === 'archive' ? [] : current.fields,
                  }));
                }
              }}
            />
          )}
        </EditorField>
        <EditorField label="可更新字段">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              multiple
              filter
              maxTagCount={3}
              showRestTagsPopover
              placeholder={action.kind === 'archive' ? '归档动作无需填写字段' : '选择动作中可更新的字段'}
              disabled={action.kind === 'archive'}
              value={action.kind === 'archive' ? [] : action.fields}
              optionList={fieldOptions(model)}
              onChange={(value) => onUpdate((current) => ({ ...current, fields: asStringArray(value) }))}
            />
          )}
        </EditorField>
        <EditorField label="审批设置">
          {() => (
            <Space className="app-builder-action-approval" align="center" spacing={8}>
              <Switch
                checked={action.approval}
                aria-label="是否需要审批"
                onChange={(checked) =>
                  onUpdate((current) => ({
                    ...current,
                    approval: checked,
                    workflowDefinitionId: checked ? current.workflowDefinitionId : undefined,
                  }))
                }
              />
              <Typography.Text size="small" type="tertiary">
                {action.approval ? '执行后生成待审批变更' : '执行后立即生效'}
              </Typography.Text>
            </Space>
          )}
        </EditorField>
        {action.approval && (
          <EditorField label="审批方式">
            {(labelId) => (
              <Select
                aria-labelledby={labelId}
                filter
                value={action.workflowDefinitionId ?? 0}
                optionList={[
                  { value: 0, label: '台账内审批' },
                  ...workflows.map(({ id, name }) => ({ value: id, label: name })),
                ]}
                onChange={(value) =>
                  onUpdate((current) => ({
                    ...current,
                    workflowDefinitionId: typeof value === 'number' && value > 0 ? value : undefined,
                  }))
                }
              />
            )}
          </EditorField>
        )}
      </div>
      <EditorRemoveButton
        label="删除动作"
        onClick={() => confirmRemove('删除业务动作', `确认删除动作「${action.label || action.key}」？`, onRemove)}
      />
    </div>
  );
}

export function ActionsEditor({
  definition,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  onChange: (next: AppBuilderDefinition) => void;
}>) {
  const { data: workflows = [], isError } = useAppBuilderWorkflowOptions();
  return (
    <div className="app-builder-editor">
      {isError && <Typography.Text type="danger">工作流选项加载失败，请刷新后重试。</Typography.Text>}
      {definition.models.length === 0 ? (
        <Empty description="请先在「模型与字段」中添加模型" />
      ) : (
        definition.models.map((model, modelIndex) => (
          <EditorModelSection
            key={modelIndex}
            model={model}
            addLabel="添加动作"
            onAdd={() =>
              onChange(
                withModel(definition, modelIndex, (current) => ({
                  ...current,
                  actions: [...current.actions, createStarterAction(current)],
                })),
              )
            }
          >
            {model.actions.length === 0 ? (
              <Typography.Text className="app-builder-editor-empty" type="tertiary">
                还没有业务动作
              </Typography.Text>
            ) : (
              model.actions.map((action, actionIndex) => (
                <ActionRow
                  key={actionIndex}
                  model={model}
                  action={action}
                  workflows={workflows}
                  onUpdate={(updater) =>
                    onChange(
                      withModel(definition, modelIndex, (current) => ({
                        ...current,
                        actions: current.actions.map((item, index) => (index === actionIndex ? updater(item) : item)),
                      })),
                    )
                  }
                  onRemove={() =>
                    onChange(
                      withModel(definition, modelIndex, (current) => ({
                        ...current,
                        actions: current.actions.filter((_, index) => index !== actionIndex),
                      })),
                    )
                  }
                />
              ))
            )}
          </EditorModelSection>
        ))
      )}
    </div>
  );
}
