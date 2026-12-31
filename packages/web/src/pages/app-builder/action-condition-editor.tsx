import { Button, Input, Select, Space, Typography } from '@douyinfe/semi-ui';
import { Plus } from 'lucide-react';
import {
  appBuilderActionInputTypeSpec,
  appBuilderFieldTypeSpec,
  type AppBuilderAction,
  type AppBuilderActionCondition,
  type AppBuilderActionConditionOperator,
  type AppBuilderActionConditionSource,
  type AppBuilderComparableTypeSpec,
  type AppBuilderDynamicValue,
  type AppBuilderModel,
} from '@zenith/shared/app-builder';
import { enumValueOf } from '@zenith/shared/core';
import { ACTION_CONDITION_OPERATORS, ACTION_CONDITION_OPERATOR_OPTIONS } from './action-utils';
import { EditorRemoveButton } from './editor-shared';

function inputByKey(action: AppBuilderAction, key: string) {
  return action.inputs.find((input) => input.key === key);
}

function fieldByKey(model: AppBuilderModel | undefined, key: string) {
  return model?.fields.find((field) => field.key === key);
}

function fieldTypeSpecOfCondition(
  condition: AppBuilderActionCondition,
  action: AppBuilderAction,
  ownerModel: AppBuilderModel,
): AppBuilderComparableTypeSpec | undefined {
  if (condition.source === 'input') {
    const input = inputByKey(action, condition.key);
    return input ? appBuilderActionInputTypeSpec(input) : undefined;
  }
  const field = fieldByKey(ownerModel, condition.key);
  return field ? appBuilderFieldTypeSpec(field) : undefined;
}

function conditionText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) return value.map((item) => String(item)).join(', ');
  return String(value);
}

function parseConditionRaw(spec: AppBuilderComparableTypeSpec | undefined, text: string): AppBuilderDynamicValue {
  if (!spec) return text;
  switch (spec.type) {
    case 'integer':
    case 'record': {
      const trimmed = text.trim();
      if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
      return trimmed;
    }
    case 'boolean':
      return text === 'true' ? true : text === 'false' ? false : text;
    case 'decimal':
      return text.trim();
    default:
      return text;
  }
}

function ConditionValueControl({
  spec,
  operator,
  value,
  onChange,
}: Readonly<{
  spec: AppBuilderComparableTypeSpec | undefined;
  operator: AppBuilderActionConditionOperator;
  value: AppBuilderActionCondition['value'];
  onChange: (value: AppBuilderActionCondition['value']) => void;
}>) {
  if (operator === 'is_empty' || operator === 'is_not_empty') return null;
  if (operator === 'in' || operator === 'not_in' || operator === 'contains') {
    return (
      <Input
        placeholder={operator === 'contains' ? '包含的文本' : '多个值用逗号分隔'}
        value={conditionText(value)}
        onChange={(text) => {
          if (operator === 'contains') onChange(text);
          else
            onChange(
              text
                .split(/[,，]/)
                .map((part) => part.trim())
                .filter(Boolean)
                .map((part) => parseConditionRaw(spec, part)),
            );
        }}
      />
    );
  }
  if (spec?.type === 'boolean') {
    return (
      <Select
        style={{ width: 140 }}
        showClear
        value={typeof value === 'boolean' ? String(value) : undefined}
        optionList={[
          { value: 'true', label: '是' },
          { value: 'false', label: '否' },
        ]}
        onChange={(next) => onChange(next === undefined ? undefined : next === 'true')}
      />
    );
  }
  if (spec?.type === 'enum' && spec.options?.length) {
    return (
      <Select
        style={{ width: 180 }}
        showClear
        value={typeof value === 'string' ? value : undefined}
        optionList={spec.options.map((option) => ({ value: option, label: option }))}
        onChange={(next) => onChange(typeof next === 'string' ? next : undefined)}
      />
    );
  }
  return (
    <Input
      style={{ width: 180 }}
      value={conditionText(value)}
      placeholder="比较值"
      onChange={(text) => onChange(parseConditionRaw(spec, text))}
    />
  );
}

export function ConditionsEditor({
  conditions,
  onChange,
  action,
  ownerModel,
}: Readonly<{
  conditions: AppBuilderActionCondition[] | undefined;
  onChange: (next: AppBuilderActionCondition[] | undefined) => void;
  action: AppBuilderAction;
  ownerModel: AppBuilderModel;
}>) {
  const list = conditions ?? [];
  const add = () => {
    const firstInput = action.inputs[0];
    const firstField = ownerModel.fields[0];
    const source: AppBuilderActionConditionSource = firstInput ? 'input' : 'main_field';
    onChange([
      ...list,
      {
        source,
        key: source === 'input' ? (firstInput?.key ?? '') : (firstField?.key ?? ''),
        operator: 'eq',
        value: '',
      },
    ]);
  };
  return (
    <div className="app-builder-form-context-fields">
      <div className="app-builder-inline-actions">
        <Typography.Text strong size="small">
          执行条件（全部满足才执行）
        </Typography.Text>
        <Button size="small" theme="light" icon={<Plus size={12} />} onClick={add}>
          添加条件
        </Button>
      </div>
      {list.map((condition, index) => {
        const spec = fieldTypeSpecOfCondition(condition, action, ownerModel);
        const update = (patch: Partial<AppBuilderActionCondition>) => {
          const next = { ...condition, ...patch };
          onChange(list.map((item, itemIndex) => (itemIndex === index ? next : item)));
        };
        return (
          <Space key={index} wrap spacing={8} align="center">
            <Select
              style={{ width: 120 }}
              value={condition.source}
              optionList={[
                { value: 'input', label: '动作输入' },
                { value: 'main_field', label: '主记录字段' },
              ]}
              onChange={(source) => {
                const nextSource = source === 'main_field' ? 'main_field' : 'input';
                const firstInput = action.inputs[0];
                const firstField = ownerModel.fields[0];
                update({
                  source: nextSource,
                  key: nextSource === 'input' ? (firstInput?.key ?? '') : (firstField?.key ?? ''),
                  value: '',
                });
              }}
            />
            <Select
              style={{ width: 170 }}
              value={condition.key || undefined}
              optionList={
                condition.source === 'input'
                  ? action.inputs.map((input) => ({
                      value: input.key,
                      label: `${input.label || input.key}（${input.key}）`,
                    }))
                  : ownerModel.fields.map((field) => ({
                      value: field.key,
                      label: `${field.label || field.key}（${field.key}）`,
                    }))
              }
              onChange={(key) => update({ key: typeof key === 'string' ? key : '', value: '' })}
            />
            <Select
              style={{ width: 130 }}
              value={condition.operator}
              optionList={ACTION_CONDITION_OPERATOR_OPTIONS}
              onChange={(operator) => {
                const next = enumValueOf(ACTION_CONDITION_OPERATORS, operator) as
                  | AppBuilderActionConditionOperator
                  | undefined;
                if (next) {
                  update({
                    operator: next,
                    value:
                      next === 'is_empty' || next === 'is_not_empty'
                        ? undefined
                        : next === 'in' || next === 'not_in'
                          ? []
                          : condition.value,
                  });
                }
              }}
            />
            <ConditionValueControl
              spec={spec}
              operator={condition.operator}
              value={condition.value}
              onChange={(value) => update({ value })}
            />
            <EditorRemoveButton
              label="删除条件"
              onClick={() => onChange(list.filter((_, itemIndex) => itemIndex !== index))}
            />
          </Space>
        );
      })}
    </div>
  );
}
