import { Button, Input, InputNumber, Select, Space, Tag, Typography } from '@douyinfe/semi-ui';
import { ArrowDown, ArrowUp } from 'lucide-react';
import {
  resolveActionExistingRefModel,
  type AppBuilderAction,
  type AppBuilderActionStep,
  type AppBuilderActionStepKind,
  type AppBuilderActionValue,
  type AppBuilderDefinition,
  type AppBuilderDynamicValue,
  type AppBuilderField,
  type AppBuilderModel,
  type AppBuilderRecordRef,
} from '@zenith/shared/app-builder';
import { enumValueOf } from '@zenith/shared/core';
import { ACTION_STEP_KINDS, ACTION_STEP_KIND_LABELS, ACTION_STEP_KIND_OPTIONS } from './action-utils';
import { nextUniqueKey } from './definition-utils';
import { EditorField, EditorRemoveButton, confirmRemove } from './editor-shared';
import { ConditionsEditor } from './action-condition-editor';

function nextActionStepKey(action: AppBuilderAction): string {
  return nextUniqueKey(
    `step_${action.steps.length + 1}`,
    action.steps.map((step) => step.key),
  );
}

function createActionStep(
  kind: AppBuilderActionStepKind,
  model: AppBuilderModel,
  action: AppBuilderAction,
): AppBuilderActionStep {
  const key = nextActionStepKey(action);
  if (kind === 'create') return { key, kind, model: model.key, values: {} };
  if (kind === 'archive') return { key, kind, target: { kind: 'main' } };
  if (kind === 'relate') {
    const relation = model.fields.find((field) => field.type === 'relation');
    return {
      key,
      kind,
      source: { kind: 'main' },
      field: relation?.key ?? '',
      target: relation?.targetModel ? { kind: 'input', key: '' } : { kind: 'main' },
    };
  }
  const firstField = model.fields[0];
  return {
    key,
    kind,
    target: { kind: 'main' },
    values: firstField ? { [firstField.key]: { kind: 'literal', value: null } } : {},
  };
}

function modelByKey(definition: AppBuilderDefinition, key: string | undefined) {
  return definition.models.find((model) => model.key === key);
}

function fieldByKey(model: AppBuilderModel | undefined, key: string) {
  return model?.fields.find((field) => field.key === key);
}

function defaultLiteral(): AppBuilderActionValue {
  return { kind: 'literal', value: null };
}

function RefEditor({
  refValue,
  onChange,
  action,
  ownerModel,
  allowStep,
  stepIndex,
}: Readonly<{
  refValue: AppBuilderRecordRef;
  onChange: (next: AppBuilderRecordRef) => void;
  action: AppBuilderAction;
  ownerModel: AppBuilderModel;
  allowStep: boolean;
  stepIndex: number;
}>) {
  const kindOptions = [
    { value: 'main', label: `主记录（${ownerModel.label || ownerModel.key}）` },
    ...(action.inputs.some((input) => input.type === 'record') ? [{ value: 'input', label: '动作输入记录' }] : []),
  ];
  return (
    <Space wrap spacing={8}>
      <Select
        style={{ width: 180 }}
        value={refValue.kind === 'step' ? undefined : refValue.kind}
        optionList={kindOptions}
        onChange={(kind) => {
          if (kind === 'main') onChange({ kind: 'main' });
          else if (kind === 'input') {
            const first = action.inputs.find((input) => input.type === 'record');
            onChange({ kind: 'input', key: first?.key ?? '' });
          }
        }}
      />
      {refValue.kind === 'input' && (
        <Select
          style={{ width: 180 }}
          value={refValue.key || undefined}
          placeholder="选择记录输入"
          optionList={action.inputs
            .filter((input) => input.type === 'record')
            .map((input) => ({ value: input.key, label: `${input.label || input.key}（${input.key}）` }))}
          onChange={(key) => onChange({ kind: 'input', key: typeof key === 'string' ? key : '' })}
        />
      )}
      {allowStep &&
        action.steps
          .slice(0, stepIndex)
          .filter((step) => step.kind === 'create')
          .map((step) => (
            <Tag
              key={step.key}
              color={refValue.kind === 'step' && refValue.step === step.key ? 'blue' : 'grey'}
              style={{ cursor: 'pointer' }}
              onClick={() => onChange({ kind: 'step', step: step.key })}
            >
              步骤「{step.key}」
            </Tag>
          ))}
      {refValue.kind === 'step' && <Tag color="blue">引用步骤 {refValue.step}</Tag>}
    </Space>
  );
}

function defaultExpressionFor(
  kind: AppBuilderActionValue['kind'],
  action: AppBuilderAction,
  stepsBefore: readonly AppBuilderActionStep[],
): AppBuilderActionValue {
  if (kind === 'literal') return defaultLiteral();
  if (kind === 'input') return { kind: 'input', key: action.inputs[0]?.key ?? '' };
  if (kind === 'main_field') return { kind: 'main_field', field: '' };
  if (kind === 'main_record') return { kind: 'main_record' };
  if (kind === 'input_record') {
    return { kind: 'input_record', key: action.inputs.find((input) => input.type === 'record')?.key ?? '' };
  }
  const createStep = stepsBefore.find((step) => step.kind === 'create');
  return { kind: 'step_record', step: createStep?.key ?? '' };
}

function LiteralControl({
  field,
  value,
  onChange,
}: Readonly<{
  field: AppBuilderField | undefined;
  value: AppBuilderDynamicValue | undefined;
  onChange: (value: AppBuilderDynamicValue) => void;
}>) {
  if (!field) return <Input disabled placeholder="请选择目标字段" />;
  if (field.type === 'boolean') {
    return (
      <Select
        style={{ width: 150 }}
        value={typeof value === 'boolean' ? String(value) : undefined}
        placeholder="选择字面量"
        optionList={[
          { value: 'true', label: '是' },
          { value: 'false', label: '否' },
        ]}
        onChange={(next) => onChange(next === 'true')}
      />
    );
  }
  if (field.type === 'enum') {
    return (
      <Select
        style={{ width: 160 }}
        value={typeof value === 'string' ? value : undefined}
        placeholder="选择枚举值"
        optionList={(field.options ?? []).map((option) => ({ value: option, label: option }))}
        onChange={(next) => onChange(typeof next === 'string' ? next : '')}
      />
    );
  }
  if (field.type === 'integer' || field.type === 'relation') {
    return (
      <InputNumber
        style={{ width: 150 }}
        precision={0}
        value={typeof value === 'number' ? value : undefined}
        placeholder={field.type === 'relation' ? '关联记录 ID' : '整数'}
        onChange={(next) => onChange(typeof next === 'number' ? next : null)}
      />
    );
  }
  return (
    <Input
      style={{ width: 180 }}
      value={value === null || value === undefined ? '' : String(value)}
      placeholder={field.type === 'date' ? 'YYYY-MM-DD' : field.type === 'decimal' ? '如 12.50' : '字面量'}
      onChange={(text) => onChange(text === '' ? null : text)}
    />
  );
}

function ValueExpressionEditor({
  expression,
  onChange,
  ownerModel: mainModel,
  action,
  targetField,
  stepsBefore,
}: Readonly<{
  expression: AppBuilderActionValue;
  onChange: (next: AppBuilderActionValue) => void;
  ownerModel: AppBuilderModel;
  action: AppBuilderAction;
  targetField: AppBuilderField | undefined;
  stepsBefore: readonly AppBuilderActionStep[];
}>) {
  const kindOptions = [
    { value: 'literal', label: '字面量' },
    { value: 'input', label: '动作输入' },
    { value: 'main_field', label: '主记录字段' },
    { value: 'main_record', label: '主记录引用' },
    { value: 'input_record', label: '输入记录引用' },
    { value: 'step_record', label: '先前步骤记录' },
  ];
  return (
    <Space wrap spacing={8} align="center">
      <Select
        style={{ width: 130 }}
        value={expression.kind}
        optionList={kindOptions}
        onChange={(next) => {
          if (typeof next === 'string') {
            onChange(defaultExpressionFor(next as AppBuilderActionValue['kind'], action, stepsBefore));
          }
        }}
      />
      {expression.kind === 'literal' && (
        <LiteralControl
          field={targetField}
          value={expression.value}
          onChange={(value) => onChange({ kind: 'literal', value })}
        />
      )}
      {expression.kind === 'input' && (
        <Select
          style={{ width: 180 }}
          value={expression.key || undefined}
          placeholder="选择动作输入"
          optionList={action.inputs.map((input) => ({
            value: input.key,
            label: `${input.label || input.key}（${input.key}）`,
          }))}
          onChange={(key) => onChange({ kind: 'input', key: typeof key === 'string' ? key : '' })}
        />
      )}
      {expression.kind === 'main_field' && (
        <Select
          style={{ width: 180 }}
          value={expression.field || undefined}
          placeholder="选择主模型字段"
          optionList={(mainModel?.fields ?? []).map((field) => ({
            value: field.key,
            label: `${field.label || field.key}（${field.key}）`,
          }))}
          onChange={(field) => onChange({ kind: 'main_field', field: typeof field === 'string' ? field : '' })}
        />
      )}
      {expression.kind === 'main_record' && <Tag>主记录 ID</Tag>}
      {expression.kind === 'input_record' && (
        <Select
          style={{ width: 180 }}
          value={expression.key || undefined}
          placeholder="选择记录输入"
          optionList={action.inputs
            .filter((input) => input.type === 'record')
            .map((input) => ({ value: input.key, label: `${input.label || input.key}（${input.key}）` }))}
          onChange={(key) => onChange({ kind: 'input_record', key: typeof key === 'string' ? key : '' })}
        />
      )}
      {expression.kind === 'step_record' && (
        <Select
          style={{ width: 180 }}
          value={expression.step || undefined}
          placeholder="选择先前创建步骤"
          optionList={stepsBefore
            .filter((step) => step.kind === 'create')
            .map((step) => ({ value: step.key, label: `步骤「${step.key}」` }))}
          onChange={(step) => onChange({ kind: 'step_record', step: typeof step === 'string' ? step : '' })}
        />
      )}
    </Space>
  );
}

function StepValuesEditor({
  action,
  ownerModel,
  targetModel,
  values,
  onChange,
  stepsBefore,
}: Readonly<{
  action: AppBuilderAction;
  ownerModel: AppBuilderModel;
  targetModel: AppBuilderModel | undefined;
  values: Record<string, AppBuilderActionValue>;
  onChange: (next: Record<string, AppBuilderActionValue>) => void;
  stepsBefore: readonly AppBuilderActionStep[];
}>) {
  const available = (targetModel?.fields ?? []).filter((field) => !Object.hasOwn(values, field.key));
  return (
    <Space vertical style={{ width: '100%' }} spacing={8}>
      <Select
        style={{ width: 240 }}
        value={undefined}
        disabled={!targetModel || available.length === 0}
        placeholder="添加写入字段"
        optionList={available.map((field) => ({
          value: field.key,
          label: `${field.label || field.key}（${field.key}）`,
        }))}
        onChange={(fieldKey) => {
          if (typeof fieldKey !== 'string') return;
          onChange({
            ...values,
            [fieldKey]: defaultLiteral(),
          });
        }}
      />
      {Object.entries(values).map(([fieldKey, expression]) => {
        const targetField = fieldByKey(targetModel, fieldKey);
        return (
          <div key={fieldKey} className="app-builder-form-field-row">
            <div className="app-builder-form-field-row__key">
              <Typography.Text strong>{targetField?.label || fieldKey}</Typography.Text>
              <Typography.Text type="tertiary" size="small">
                {fieldKey} · {targetField?.type ?? '未知'}
              </Typography.Text>
            </div>
            <ValueExpressionEditor
              expression={expression}
              ownerModel={ownerModel}
              action={action}
              targetField={targetField}
              stepsBefore={stepsBefore}
              onChange={(next) =>
                onChange({
                  ...values,
                  [fieldKey]: next,
                })
              }
            />
            <EditorRemoveButton
              label="移除写入字段"
              onClick={() => {
                const next = { ...values };
                delete next[fieldKey];
                onChange(next);
              }}
            />
          </div>
        );
      })}
    </Space>
  );
}

function replaceStep(
  steps: readonly AppBuilderActionStep[],
  stepIndex: number,
  next: AppBuilderActionStep,
): AppBuilderActionStep[] {
  return steps.map((step, index) => (index === stepIndex ? next : step));
}

function StepCard({
  definition,
  ownerModel,
  action,
  step,
  stepIndex,
  onUpdate,
  onMove,
  onRemove,
}: Readonly<{
  definition: AppBuilderDefinition;
  ownerModel: AppBuilderModel;
  action: AppBuilderAction;
  step: AppBuilderActionStep;
  stepIndex: number;
  onUpdate: (next: AppBuilderActionStep) => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
}>) {
  const createTargetModel = step.kind === 'create' ? modelByKey(definition, step.model) : undefined;
  const updateTargetModelKey =
    step.kind === 'update'
      ? resolveActionExistingRefModel(action, ownerModel.key, step.target)
      : step.kind === 'relate'
        ? resolveActionExistingRefModel(action, ownerModel.key, step.source)
        : step.kind === 'archive'
          ? resolveActionExistingRefModel(action, ownerModel.key, step.target)
          : undefined;
  const updateTargetModel = updateTargetModelKey ? modelByKey(definition, updateTargetModelKey) : undefined;
  const relateSourceModel = step.kind === 'relate' ? modelByKey(definition, updateTargetModelKey) : undefined;
  return (
    <section className="zx-panel app-builder-editor-section">
      <div className="app-builder-section-head">
        <h4 className="app-builder-section-title">
          步骤 {stepIndex + 1} · {ACTION_STEP_KIND_LABELS[step.kind]}
          <Typography.Text type="tertiary" size="small">
            {step.key}
          </Typography.Text>
        </h4>
        <Space spacing={4}>
          <Button
            size="small"
            theme="borderless"
            icon={<ArrowUp size={14} />}
            disabled={stepIndex === 0}
            onClick={() => onMove(-1)}
          />
          <Button
            size="small"
            theme="borderless"
            icon={<ArrowDown size={14} />}
            disabled={stepIndex === action.steps.length - 1}
            onClick={() => onMove(1)}
          />
          <EditorRemoveButton
            label="删除步骤"
            onClick={() => confirmRemove('删除步骤', `确认删除步骤「${step.key}」？`, onRemove)}
          />
        </Space>
      </div>
      <div className="app-builder-edit-grid">
        <EditorField label="步骤标识">
          {(labelId) => (
            <Input
              aria-labelledby={labelId}
              value={step.key}
              placeholder="如 update_main"
              onChange={(key) => onUpdate({ ...step, key: key.trim() })}
            />
          )}
        </EditorField>
        <EditorField label="写入类型">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              value={step.kind}
              optionList={ACTION_STEP_KIND_OPTIONS}
              onChange={(kind) => {
                const nextKind = enumValueOf(ACTION_STEP_KINDS, kind) as AppBuilderActionStepKind | undefined;
                if (!nextKind) return;
                const created = createActionStep(nextKind, ownerModel, {
                  ...action,
                  steps: action.steps.filter((item) => item.key !== step.key),
                });
                onUpdate({ ...created, key: step.key, when: step.when } as AppBuilderActionStep);
              }}
            />
          )}
        </EditorField>
        {step.kind === 'create' && (
          <EditorField label="创建模型">
            {(labelId) => (
              <Select
                aria-labelledby={labelId}
                style={{ width: '100%' }}
                value={step.model || undefined}
                placeholder="选择模型"
                optionList={definition.models.map((model) => ({
                  value: model.key,
                  label: `${model.label || model.key}（${model.key}）`,
                }))}
                onChange={(modelKey) =>
                  onUpdate({
                    ...step,
                    model: typeof modelKey === 'string' ? modelKey : '',
                    values: {},
                  })
                }
              />
            )}
          </EditorField>
        )}
        {(step.kind === 'update' || step.kind === 'archive') && (
          <EditorField label="目标记录">
            {() => (
              <RefEditor
                refValue={step.target}
                onChange={(target) => onUpdate({ ...step, target })}
                action={action}
                ownerModel={ownerModel}
                allowStep={false}
                stepIndex={stepIndex}
              />
            )}
          </EditorField>
        )}
        {step.kind === 'relate' && (
          <>
            <EditorField label="源记录">
              {() => (
                <RefEditor
                  refValue={step.source}
                  onChange={(source) => onUpdate({ ...step, source })}
                  action={action}
                  ownerModel={ownerModel}
                  allowStep={false}
                  stepIndex={stepIndex}
                />
              )}
            </EditorField>
            <EditorField label="关联字段">
              {(labelId) => (
                <Select
                  aria-labelledby={labelId}
                  style={{ width: '100%' }}
                  value={step.field || undefined}
                  placeholder="选择关联字段"
                  optionList={(relateSourceModel?.fields ?? [])
                    .filter((field) => field.type === 'relation')
                    .map((field) => ({
                      value: field.key,
                      label: `${field.label || field.key}（${field.key} → ${field.targetModel ?? '?'}）`,
                    }))}
                  onChange={(field) => onUpdate({ ...step, field: typeof field === 'string' ? field : '' })}
                />
              )}
            </EditorField>
            <EditorField label="赋值记录">
              {() => (
                <RefEditor
                  refValue={step.target}
                  onChange={(target) => onUpdate({ ...step, target })}
                  action={action}
                  ownerModel={ownerModel}
                  allowStep
                  stepIndex={stepIndex}
                />
              )}
            </EditorField>
          </>
        )}
      </div>
      {step.kind !== 'archive' && step.kind !== 'relate' && (
        <div className="app-builder-editor-section">
          <Typography.Text strong size="small">
            写入字段
          </Typography.Text>
          <StepValuesEditor
            action={action}
            ownerModel={ownerModel}
            targetModel={step.kind === 'create' ? createTargetModel : updateTargetModel}
            values={step.values}
            stepsBefore={action.steps.slice(0, stepIndex)}
            onChange={(values) => onUpdate({ ...step, values })}
          />
        </div>
      )}
      <ConditionsEditor
        conditions={step.when}
        onChange={(when) => onUpdate({ ...step, when })}
        action={action}
        ownerModel={ownerModel}
      />
    </section>
  );
}

export function ActionStepsEditor({
  definition,
  ownerModel,
  action,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  ownerModel: AppBuilderModel;
  action: AppBuilderAction;
  onChange: (next: AppBuilderAction) => void;
}>) {
  const updateStep = (index: number, next: AppBuilderActionStep) =>
    onChange({ ...action, steps: replaceStep(action.steps, index, next) });
  const moveStep = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= action.steps.length) return;
    const steps = [...action.steps];
    const [item] = steps.splice(index, 1);
    if (item) steps.splice(target, 0, item);
    onChange({ ...action, steps });
  };
  return (
    <div className="app-builder-editor-section">
      <div className="app-builder-section-head">
        <Typography.Text strong size="small">
          写入步骤（按顺序在同一事务执行）
        </Typography.Text>
        <Select
          style={{ width: 180 }}
          value={undefined}
          placeholder="添加步骤"
          optionList={ACTION_STEP_KIND_OPTIONS}
          onChange={(kind) => {
            const nextKind = enumValueOf(ACTION_STEP_KINDS, kind) as AppBuilderActionStepKind | undefined;
            if (nextKind)
              onChange({ ...action, steps: [...action.steps, createActionStep(nextKind, ownerModel, action)] });
          }}
        />
      </div>
      {action.steps.length === 0 ? (
        <Typography.Text type="tertiary" size="small">
          还没有写入步骤，请添加创建、更新、归档或关联赋值步骤。
        </Typography.Text>
      ) : (
        action.steps.map((step, index) => (
          <StepCard
            key={`${step.key}-${index}`}
            definition={definition}
            ownerModel={ownerModel}
            action={action}
            step={step}
            stepIndex={index}
            onUpdate={(next) => updateStep(index, next)}
            onMove={(direction) => moveStep(index, direction)}
            onRemove={() => onChange({ ...action, steps: action.steps.filter((_, itemIndex) => itemIndex !== index) })}
          />
        ))
      )}
    </div>
  );
}
