import { createLabelOptionsFromMap } from '@zenith/shared/core';
import {
  APP_BUILDER_ACTION_CONDITION_OPERATORS,
  APP_BUILDER_ACTION_INPUT_TYPES,
  APP_BUILDER_ACTION_MODES,
  APP_BUILDER_ACTION_STEP_KINDS,
  type AppBuilderAction,
  type AppBuilderActionConditionOperator,
  type AppBuilderActionInputType,
  type AppBuilderActionMode,
  type AppBuilderActionStepKind,
  type AppBuilderActionValue,
} from '@zenith/shared/app-builder';

export const ACTION_MODE_LABELS: Record<AppBuilderActionMode, string> = {
  immediate: '立即执行',
  ledger: '台账审批',
  workflow: '工作流审批',
};

export const ACTION_MODE_OPTIONS = createLabelOptionsFromMap(ACTION_MODE_LABELS);

export const ACTION_INPUT_TYPE_LABELS: Record<AppBuilderActionInputType, string> = {
  text: '文本',
  integer: '整数',
  decimal: '小数',
  boolean: '布尔',
  date: '日期',
  enum: '枚举',
  record: '记录引用',
};

export const ACTION_INPUT_TYPE_OPTIONS = createLabelOptionsFromMap(ACTION_INPUT_TYPE_LABELS);

export const ACTION_STEP_KIND_LABELS: Record<AppBuilderActionStepKind, string> = {
  create: '创建记录',
  update: '更新记录',
  archive: '归档记录',
  relate: '关联赋值',
};

export const ACTION_STEP_KIND_OPTIONS = createLabelOptionsFromMap(ACTION_STEP_KIND_LABELS);

export const ACTION_CONDITION_OPERATOR_LABELS: Record<AppBuilderActionConditionOperator, string> = {
  eq: '等于',
  ne: '不等于',
  gt: '大于',
  gte: '大于等于',
  lt: '小于',
  lte: '小于等于',
  in: '属于集合',
  not_in: '不属于集合',
  contains: '包含',
  is_empty: '为空',
  is_not_empty: '不为空',
};

export const ACTION_CONDITION_OPERATOR_OPTIONS = createLabelOptionsFromMap(ACTION_CONDITION_OPERATOR_LABELS);

export const ACTION_MODES = APP_BUILDER_ACTION_MODES;
export const ACTION_INPUT_TYPES = APP_BUILDER_ACTION_INPUT_TYPES;
export const ACTION_STEP_KINDS = APP_BUILDER_ACTION_STEP_KINDS;
export const ACTION_CONDITION_OPERATORS = APP_BUILDER_ACTION_CONDITION_OPERATORS;

export function mapActionFieldReferences(
  action: AppBuilderAction,
  previousKey: string,
  nextKey: string | undefined,
): AppBuilderAction {
  const mapConditions = (conditions: AppBuilderAction['steps'][number]['when']) =>
    conditions
      ?.map((condition) =>
        condition.source === 'main_field' && condition.key === previousKey && nextKey
          ? { ...condition, key: nextKey }
          : condition,
      )
      .filter((condition) => !(condition.source === 'main_field' && condition.key === previousKey && !nextKey));
  const mapValues = (values: Record<string, AppBuilderActionValue>) =>
    Object.fromEntries(
      Object.entries(values)
        .map(([field, expression]) =>
          expression.kind === 'main_field' && expression.field === previousKey && nextKey
            ? ([field, { ...expression, field: nextKey }] as const)
            : ([field, expression] as const),
        )
        .filter(
          ([, expression]) => !(expression.kind === 'main_field' && expression.field === previousKey && !nextKey),
        ),
    );
  return {
    ...action,
    steps: action.steps.map((step) => {
      const when = mapConditions(step.when);
      const base = { ...step, ...(when?.length ? { when } : { when: undefined }) };
      if (step.kind === 'create' || step.kind === 'update') {
        return { ...base, values: mapValues(step.values) } as AppBuilderAction['steps'][number];
      }
      if (step.kind === 'relate' && step.source.kind === 'main' && step.field === previousKey && nextKey) {
        return { ...base, field: nextKey } as AppBuilderAction['steps'][number];
      }
      return base as AppBuilderAction['steps'][number];
    }),
  };
}
