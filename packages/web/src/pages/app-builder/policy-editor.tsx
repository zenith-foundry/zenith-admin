import { Empty, Input, Select, Typography } from '@douyinfe/semi-ui';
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
import {
  EditorField,
  EditorModelSection,
  EditorRemoveButton,
  asStringArray,
  confirmRemove,
  fieldOptions,
} from './editor-shared';

function PolicyRow({
  model,
  policy,
  onUpdate,
  onRemove,
}: Readonly<{
  model: AppBuilderModel;
  policy: AppBuilderPolicy;
  onUpdate: (updater: (policy: AppBuilderPolicy) => AppBuilderPolicy) => void;
  onRemove: () => void;
}>) {
  const options = fieldOptions(model);
  return (
    <div className="app-builder-edit-row">
      <div className="app-builder-edit-grid app-builder-edit-grid--policies">
        <EditorField label="角色标识">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={policy.role}
              placeholder="角色编码，如 super_admin / user"
              onChange={(value) => onUpdate((current) => ({ ...current, role: value.trim() }))}
            />
          )}
        </EditorField>
        <EditorField label="数据范围">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              value={policy.scope}
              optionList={POLICY_SCOPE_OPTIONS}
              onChange={(value) => {
                const scope = enumValueOf(APP_BUILDER_POLICY_SCOPES, value) as AppBuilderPolicyScope | undefined;
                if (scope) onUpdate((current) => ({ ...current, scope }));
              }}
            />
          )}
        </EditorField>
        <EditorField label="允许操作">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              multiple
              filter
              maxTagCount={3}
              showRestTagsPopover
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
          )}
        </EditorField>
        <EditorField label="可读字段">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              multiple
              filter
              maxTagCount={3}
              showRestTagsPopover
              placeholder="选择可读字段"
              value={policy.readFields}
              optionList={options}
              onChange={(value) => onUpdate((current) => ({ ...current, readFields: asStringArray(value) }))}
            />
          )}
        </EditorField>
        <EditorField label="可写字段">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              multiple
              filter
              maxTagCount={3}
              showRestTagsPopover
              placeholder="选择可写字段"
              value={policy.writeFields}
              optionList={options}
              onChange={(value) => onUpdate((current) => ({ ...current, writeFields: asStringArray(value) }))}
            />
          )}
        </EditorField>
      </div>
      <EditorRemoveButton
        label="删除策略"
        onClick={() => confirmRemove('删除权限策略', `确认删除角色「${policy.role || '未命名'}」的策略？`, onRemove)}
      />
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
    <div className="app-builder-editor">
      {definition.models.length === 0 ? (
        <Empty description="请先在「模型与字段」中添加模型" />
      ) : (
        definition.models.map((model, modelIndex) => (
          <EditorModelSection
            key={modelIndex}
            model={model}
            addLabel="添加策略"
            onAdd={() =>
              onChange(
                withModel(definition, modelIndex, (current) => ({
                  ...current,
                  policies: [...current.policies, createStarterPolicy(current)],
                })),
              )
            }
          >
            {model.policies.length === 0 ? (
              <Typography.Text className="app-builder-editor-empty" type="tertiary">
                还没有权限策略
              </Typography.Text>
            ) : (
              model.policies.map((policy, policyIndex) => (
                <PolicyRow
                  key={policyIndex}
                  model={model}
                  policy={policy}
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
          </EditorModelSection>
        ))
      )}
    </div>
  );
}
