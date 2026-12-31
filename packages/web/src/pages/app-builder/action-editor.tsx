import { Button, Checkbox, Empty, Input, Select, Typography } from '@douyinfe/semi-ui';
import { Plus } from 'lucide-react';
import { enumValueOf } from '@zenith/shared/core';
import {
  APP_BUILDER_ACTION_INPUT_TYPES,
  APP_BUILDER_ACTION_MODES,
  type AppBuilderAction,
  type AppBuilderActionInput,
  type AppBuilderActionInputType,
  type AppBuilderActionMode,
  type AppBuilderDefinition,
  type AppBuilderModel,
} from '@zenith/shared/app-builder';
import { ACTION_INPUT_TYPE_OPTIONS, ACTION_MODE_OPTIONS } from './action-utils';
import { createStarterAction, nextUniqueKey, withModel } from './definition-utils';
import {
  EditorField,
  EditorModelSection,
  EditorRemoveButton,
  EnumOptionsInput,
  confirmRemove,
  modelOptions,
} from './editor-shared';
import { ActionStepsEditor } from './action-step-editor';
import { useAppBuilderWorkflowOptions } from '@/hooks/queries/app-builder';

function createStarterActionInput(action: AppBuilderAction): AppBuilderActionInput {
  const key = nextUniqueKey(
    `input_${action.inputs.length + 1}`,
    action.inputs.map((input) => input.key),
  );
  return { key, label: `输入 ${action.inputs.length + 1}`, type: 'text' };
}

function InputsEditor({
  definition,
  action,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  action: AppBuilderAction;
  onChange: (next: AppBuilderAction) => void;
}>) {
  const updateInput = (index: number, next: AppBuilderActionInput) =>
    onChange({
      ...action,
      inputs: action.inputs.map((input, itemIndex) => (itemIndex === index ? next : input)),
    });
  return (
    <div className="app-builder-editor-section">
      <div className="app-builder-section-head">
        <Typography.Text strong size="small">
          动作输入（独立于模型字段，供表单录入与步骤引用）
        </Typography.Text>
        <Button
          size="small"
          theme="light"
          icon={<Plus size={12} />}
          onClick={() => onChange({ ...action, inputs: [...action.inputs, createStarterActionInput(action)] })}
        >
          添加输入
        </Button>
      </div>
      {action.inputs.length === 0 ? (
        <Typography.Text type="tertiary" size="small">
          还没有动作输入，可直接在步骤中使用字面量、主记录字段或引用。
        </Typography.Text>
      ) : (
        action.inputs.map((input, index) => (
          <div key={index} className="app-builder-form-field-row">
            <div className="app-builder-edit-grid">
              <EditorField label="输入标识">
                {(labelId) => (
                  <Input
                    aria-labelledby={labelId}
                    value={input.key}
                    placeholder="如 transfer_to"
                    onChange={(key) => updateInput(index, { ...input, key: key.trim() })}
                  />
                )}
              </EditorField>
              <EditorField label="输入名称">
                {(labelId) => (
                  <Input
                    aria-labelledby={labelId}
                    value={input.label}
                    placeholder="如 调拨目的地"
                    onChange={(label) => updateInput(index, { ...input, label })}
                  />
                )}
              </EditorField>
              <EditorField label="输入类型">
                {(labelId) => (
                  <Select
                    aria-labelledby={labelId}
                    value={input.type}
                    optionList={ACTION_INPUT_TYPE_OPTIONS}
                    onChange={(typeValue) => {
                      const type = enumValueOf(APP_BUILDER_ACTION_INPUT_TYPES, typeValue) as
                        | AppBuilderActionInputType
                        | undefined;
                      if (!type) return;
                      const next: AppBuilderActionInput = {
                        ...input,
                        type,
                        options: type === 'enum' ? (input.options ?? []) : undefined,
                        model: type === 'record' ? (input.model ?? '') : undefined,
                        defaultValue: undefined,
                      };
                      updateInput(index, next);
                    }}
                  />
                )}
              </EditorField>
              {input.type === 'enum' && (
                <EditorField label="枚举选项">
                  {(labelId) => (
                    <EnumOptionsInput
                      labelId={labelId}
                      value={input.options ?? []}
                      onChange={(options) => updateInput(index, { ...input, options })}
                    />
                  )}
                </EditorField>
              )}
              {input.type === 'record' && (
                <EditorField label="引用模型">
                  {(labelId) => (
                    <Select
                      aria-labelledby={labelId}
                      style={{ width: '100%' }}
                      filter
                      value={input.model || undefined}
                      placeholder="选择记录所属模型"
                      optionList={modelOptions(definition, input.model ?? '')}
                      onChange={(model) =>
                        updateInput(index, { ...input, model: typeof model === 'string' ? model : '' })
                      }
                    />
                  )}
                </EditorField>
              )}
              <EditorField label="必填">
                {() => (
                  <Checkbox
                    checked={Boolean(input.required)}
                    onChange={(event) => updateInput(index, { ...input, required: Boolean(event.target.checked) })}
                  >
                    必填
                  </Checkbox>
                )}
              </EditorField>
            </div>
            <EditorRemoveButton
              label="删除动作输入"
              onClick={() =>
                onChange({
                  ...action,
                  inputs: action.inputs.filter((_, itemIndex) => itemIndex !== index),
                })
              }
            />
          </div>
        ))
      )}
    </div>
  );
}

function ActionRow({
  definition,
  model,
  action,
  onUpdate,
  onRemove,
  workflows,
}: Readonly<{
  definition: AppBuilderDefinition;
  model: AppBuilderModel;
  action: AppBuilderAction;
  onUpdate: (updater: (action: AppBuilderAction) => AppBuilderAction) => void;
  onRemove: () => void;
  workflows: { id: number; name: string }[];
}>) {
  return (
    <section className="zx-panel app-builder-editor-section">
      <div className="app-builder-section-head">
        <h4 className="app-builder-section-title">
          {action.label || '未命名动作'}
          <Typography.Text type="tertiary" size="small">
            {action.key} · {action.inputs.length} 个输入 · {action.steps.length} 个步骤
          </Typography.Text>
        </h4>
        <EditorRemoveButton
          label="删除动作"
          onClick={() => confirmRemove('删除业务动作', `确认删除动作「${action.label || action.key}」？`, onRemove)}
        />
      </div>
      <div className="app-builder-edit-grid app-builder-edit-grid--actions">
        <EditorField label="动作标识">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={action.key}
              placeholder="如 transfer_device"
              onChange={(key) => onUpdate((current) => ({ ...current, key: key.trim() }))}
            />
          )}
        </EditorField>
        <EditorField label="动作名称">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={action.label}
              placeholder="如 设备调拨"
              onChange={(label) => onUpdate((current) => ({ ...current, label }))}
            />
          )}
        </EditorField>
        <EditorField label="执行方式">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              value={action.mode}
              optionList={ACTION_MODE_OPTIONS}
              onChange={(modeValue) => {
                const mode = enumValueOf(APP_BUILDER_ACTION_MODES, modeValue) as AppBuilderActionMode | undefined;
                if (!mode) return;
                onUpdate((current) => ({
                  ...current,
                  mode,
                  workflowDefinitionId:
                    mode === 'workflow' ? (current.workflowDefinitionId ?? workflows[0]?.id) : undefined,
                }));
              }}
            />
          )}
        </EditorField>
        {action.mode === 'workflow' && (
          <EditorField label="审批工作流">
            {(labelId) => (
              <Select
                aria-labelledby={labelId}
                filter
                value={action.workflowDefinitionId}
                placeholder="选择已发布业务工作流"
                optionList={workflows.map(({ id, name }) => ({ value: id, label: name }))}
                onChange={(value) =>
                  onUpdate((current) => ({
                    ...current,
                    workflowDefinitionId: typeof value === 'number' ? value : undefined,
                  }))
                }
              />
            )}
          </EditorField>
        )}
      </div>
      {action.mode === 'immediate' && (
        <Typography.Text size="small" type="tertiary">
          立即执行：在同一事务内直接校验并写入所有步骤；不可写入受审批保护的字段。
        </Typography.Text>
      )}
      {action.mode === 'ledger' && (
        <Typography.Text size="small" type="tertiary">
          台账审批：提交后仅生成待审批提案，审批通过后按冻结方案在单个事务内写入全部步骤。
        </Typography.Text>
      )}
      {action.mode === 'workflow' && (
        <Typography.Text size="small" type="tertiary">
          工作流审批：绑定已发布业务工作流，审批通过后按冻结方案在单个事务内写入全部步骤。
        </Typography.Text>
      )}
      <InputsEditor definition={definition} action={action} onChange={(next) => onUpdate(() => next)} />
      <ActionStepsEditor
        definition={definition}
        ownerModel={model}
        action={action}
        onChange={(next) => onUpdate(() => next)}
      />
    </section>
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
                  definition={definition}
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
