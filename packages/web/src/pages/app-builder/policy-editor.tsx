import { Button, Empty, Input, Select, Typography } from '@douyinfe/semi-ui';
import { Plus, Trash2 } from 'lucide-react';
import { enumValueOf } from '@zenith/shared/core';
import {
  APP_BUILDER_POLICY_OPERATIONS,
  APP_BUILDER_POLICY_SCOPES,
  type AppBuilderDefinition,
  type AppBuilderModel,
  type AppBuilderPolicy,
  type AppBuilderPolicyOperation,
  type AppBuilderPolicyScope,
} from '@zenith/shared/app-builder';
import { POLICY_OPERATION_OPTIONS, POLICY_SCOPE_OPTIONS, createStarterPolicy, withModel } from './definition-utils';
import { asStringArray, confirmRemove, fieldOptions } from './editor-shared';

function PolicyCard({
  model,
  policy,
  policyIndex,
  onUpdate,
  onRemove,
}: Readonly<{
  model: AppBuilderModel;
  policy: AppBuilderPolicy;
  policyIndex: number;
  onUpdate: (updater: (policy: AppBuilderPolicy) => AppBuilderPolicy) => void;
  onRemove: () => void;
}>) {
  const options = fieldOptions(model);
  return (
    <div className="app-builder-item-card">
      <div className="app-builder-item-card__head">
        <Typography.Text strong>策略 {policyIndex + 1}</Typography.Text>
        <Button
          theme="borderless"
          type="danger"
          size="small"
          icon={<Trash2 size={14} />}
          onClick={() => confirmRemove('删除权限策略', `确认删除角色「${policy.role || '未命名'}」的策略？`, onRemove)}
        >
          删除策略
        </Button>
      </div>
      <div className="app-builder-row">
        <div>
          <Typography.Text size="small" type="tertiary">
            角色标识
          </Typography.Text>
          <Input
            value={policy.role}
            placeholder="角色编码，如 super_admin / user"
            onChange={(value) => onUpdate((current) => ({ ...current, role: value.trim() }))}
          />
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            数据范围
          </Typography.Text>
          <Select
            style={{ width: '100%' }}
            value={policy.scope}
            optionList={POLICY_SCOPE_OPTIONS}
            onChange={(value) => {
              const scope = enumValueOf(APP_BUILDER_POLICY_SCOPES, value) as AppBuilderPolicyScope | undefined;
              if (scope) onUpdate((current) => ({ ...current, scope }));
            }}
          />
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            允许操作
          </Typography.Text>
          <Select
            multiple
            filter
            maxTagCount={3}
            showRestTagsPopover
            style={{ width: '100%' }}
            placeholder="选择操作"
            value={policy.operations}
            optionList={POLICY_OPERATION_OPTIONS}
            onChange={(value) =>
              onUpdate((current) => ({
                ...current,
                operations: asStringArray(value).filter((item): item is AppBuilderPolicyOperation =>
                  Boolean(enumValueOf(APP_BUILDER_POLICY_OPERATIONS, item)),
                ),
              }))
            }
          />
        </div>
      </div>
      <div className="app-builder-row app-builder-row--wide">
        <div>
          <Typography.Text size="small" type="tertiary">
            可读字段
          </Typography.Text>
          <Select
            multiple
            filter
            maxTagCount={3}
            showRestTagsPopover
            style={{ width: '100%' }}
            placeholder="选择可读字段"
            value={policy.readFields}
            optionList={options}
            onChange={(value) => onUpdate((current) => ({ ...current, readFields: asStringArray(value) }))}
          />
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            可写字段
          </Typography.Text>
          <Select
            multiple
            filter
            maxTagCount={3}
            showRestTagsPopover
            style={{ width: '100%' }}
            placeholder="选择可写字段"
            value={policy.writeFields}
            optionList={options}
            onChange={(value) => onUpdate((current) => ({ ...current, writeFields: asStringArray(value) }))}
          />
        </div>
      </div>
    </div>
  );
}

export function PoliciesEditor({
  definition,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  onChange: (next: AppBuilderDefinition) => void;
}>) {
  return (
    <div className="app-builder-model-section">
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
                      policies: [...current.policies, createStarterPolicy(current)],
                    })),
                  )
                }
              >
                添加策略
              </Button>
            </div>
            {model.policies.length === 0 ? (
              <Empty description="还没有权限策略，添加角色策略以控制数据范围与字段读写" />
            ) : (
              model.policies.map((policy, policyIndex) => (
                <PolicyCard
                  key={policyIndex}
                  model={model}
                  policy={policy}
                  policyIndex={policyIndex}
                  onUpdate={(updater) =>
                    onChange(
                      withModel(definition, modelIndex, (current) => ({
                        ...current,
                        policies: current.policies.map((item, index) => (index === policyIndex ? updater(item) : item)),
                      })),
                    )
                  }
                  onRemove={() =>
                    onChange(
                      withModel(definition, modelIndex, (current) => ({
                        ...current,
                        policies: current.policies.filter((_, index) => index !== policyIndex),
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
