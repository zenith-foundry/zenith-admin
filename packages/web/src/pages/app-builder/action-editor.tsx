import { Button, Empty, Input, Select, Space, Switch, Typography } from '@douyinfe/semi-ui';
import { Plus, Trash2 } from 'lucide-react';
import { enumValueOf } from '@zenith/shared/core';
import {
  APP_BUILDER_ACTION_KINDS,
  type AppBuilderAction,
  type AppBuilderActionKind,
  type AppBuilderDefinition,
  type AppBuilderModel,
} from '@zenith/shared/app-builder';
import { ACTION_KIND_OPTIONS, createStarterAction, fieldLabelOf, withModel } from './definition-utils';
import { asStringArray, confirmRemove, fieldOptions } from './editor-shared';
import { useAppBuilderWorkflowOptions } from '@/hooks/queries/app-builder';

function ActionCard({
  model,
  action,
  actionIndex,
  onUpdate,
  onRemove,
  workflows,
}: Readonly<{
  model: AppBuilderModel;
  action: AppBuilderAction;
  actionIndex: number;
  onUpdate: (updater: (action: AppBuilderAction) => AppBuilderAction) => void;
  onRemove: () => void;
  workflows: { id: number; name: string }[];
}>) {
  return (
    <div className="app-builder-item-card">
      <div className="app-builder-item-card__head">
        <Typography.Text strong>动作 {actionIndex + 1}</Typography.Text>
        <Button
          theme="borderless"
          type="danger"
          size="small"
          icon={<Trash2 size={14} />}
          onClick={() => confirmRemove('删除业务动作', `确认删除动作「${action.label || action.key}」？`, onRemove)}
        >
          删除动作
        </Button>
      </div>
      <div className="app-builder-row app-builder-row--wide">
        <div>
          <Typography.Text size="small" type="tertiary">
            动作标识
          </Typography.Text>
          <Input
            value={action.key}
            placeholder="如 approve_device"
            onChange={(value) => onUpdate((current) => ({ ...current, key: value.trim() }))}
          />
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            动作名称
          </Typography.Text>
          <Input
            value={action.label}
            placeholder="如 启用设备"
            onChange={(value) => onUpdate((current) => ({ ...current, label: value }))}
          />
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            动作类型
          </Typography.Text>
          <Select
            style={{ width: '100%' }}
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
        </div>
      </div>
      <div className="app-builder-row app-builder-row--wide">
        <div>
          <Typography.Text size="small" type="tertiary">
            可更新字段
          </Typography.Text>
          <Select
            multiple
            filter
            maxTagCount={3}
            showRestTagsPopover
            style={{ width: '100%' }}
            placeholder={action.kind === 'archive' ? '归档动作无需填写字段' : '选择动作中可更新的字段'}
            disabled={action.kind === 'archive'}
            value={action.kind === 'archive' ? [] : action.fields}
            optionList={fieldOptions(model)}
            onChange={(value) => onUpdate((current) => ({ ...current, fields: asStringArray(value) }))}
          />
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            审批设置
          </Typography.Text>
          <Space align="center" spacing={8}>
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
        </div>
        {action.approval && (
          <div>
            <Typography.Text size="small" type="tertiary">
              审批方式
            </Typography.Text>
            <Select
              aria-label="审批方式"
              style={{ width: '100%' }}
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
          </div>
        )}
      </div>
      {action.fields.length > 0 && action.kind === 'update' && (
        <div className="app-builder-item-card__hint">
          可更新字段：{action.fields.map((key) => `${fieldLabelOf(model, key)}（${key}）`).join('、')}
        </div>
      )}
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
    <div className="app-builder-model-section">
      {isError && <Typography.Text type="danger">工作流选项加载失败，请刷新后重试。</Typography.Text>}
      {definition.models.length === 0 ? (
        <Empty description="请先在「模型与字段」中添加模型" />
      ) : (
        definition.models.map((model, modelIndex) => (
          <div key={modelIndex} className="app-builder-item-card">
            <div className="app-builder-item-card__head">
              <div className="app-builder-item-card__title">
                {model.label || '未命名模型'}{' '}
                <Typography.Text type="tertiary" size="small">
                  ({model.key})
                </Typography.Text>
              </div>
              <Button
                size="small"
                theme="light"
                icon={<Plus size={14} />}
                onClick={() =>
                  onChange(
                    withModel(definition, modelIndex, (current) => ({
                      ...current,
                      actions: [...current.actions, createStarterAction(current)],
                    })),
                  )
                }
              >
                添加动作
              </Button>
            </div>
            {model.actions.length === 0 ? (
              <Empty description="还没有业务动作，可添加更新字段或归档动作，并配置是否需要审批" />
            ) : (
              model.actions.map((action, actionIndex) => (
                <ActionCard
                  key={actionIndex}
                  model={model}
                  action={action}
                  actionIndex={actionIndex}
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
          </div>
        ))
      )}
    </div>
  );
}
