import type { AppBuilderActionConditionOperator } from './constants';
import type {
  AppBuilderAction,
  AppBuilderActionCondition,
  AppBuilderActionInput,
  AppBuilderActionStep,
  AppBuilderDynamicValue,
  AppBuilderField,
  AppBuilderModel,
  AppBuilderRecordRef,
} from './definition';

export type AppBuilderComparableType = 'text' | 'integer' | 'decimal' | 'boolean' | 'date' | 'enum' | 'record';

export interface AppBuilderComparableTypeSpec {
  readonly type: AppBuilderComparableType;
  readonly options?: readonly string[];
  readonly model?: string;
}

export type AppBuilderActionInputParseResult =
  | { readonly ok: true; readonly value: AppBuilderDynamicValue }
  | { readonly ok: false; readonly message: string };

const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;
const DECIMAL_RE = /^-?\d{1,18}(?:\.\d{1,6})?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isInt32(value: number): boolean {
  return Number.isInteger(value) && value >= INT32_MIN && value <= INT32_MAX;
}

function parsePositiveId(value: unknown): number | undefined {
  if (typeof value === 'number') return isInt32(value) && value > 0 ? value : undefined;
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value.trim())) return undefined;
  const parsed = Number(value.trim());
  return isInt32(parsed) && parsed > 0 ? parsed : undefined;
}

function isValidDateText(text: string): boolean {
  if (!DATE_RE.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text;
}

function specOfInput(input: Pick<AppBuilderActionInput, 'type' | 'options' | 'model'>): AppBuilderComparableTypeSpec {
  return {
    type: input.type,
    ...(input.type === 'enum' ? { options: input.options ?? [] } : {}),
    ...(input.type === 'record' ? { model: input.model } : {}),
  };
}

export function appBuilderFieldTypeSpec(
  field: Pick<AppBuilderField, 'type' | 'options' | 'targetModel'>,
): AppBuilderComparableTypeSpec {
  if (field.type === 'relation') {
    return { type: 'record', model: field.targetModel };
  }
  return {
    type: field.type,
    ...(field.type === 'enum' ? { options: field.options ?? [] } : {}),
  };
}

export function appBuilderActionInputTypeSpec(
  input: Pick<AppBuilderActionInput, 'type' | 'options' | 'model'>,
): AppBuilderComparableTypeSpec {
  return specOfInput(input);
}

/** 解析动作输入 / 值（null 表示清空，由调用方决定是否允许必填）。 */
export function parseAppBuilderActionInputValue(
  input: Pick<AppBuilderActionInput, 'label' | 'type' | 'options' | 'model'>,
  raw: unknown,
): AppBuilderActionInputParseResult {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  const label = input.label;
  switch (input.type) {
    case 'text': {
      if (typeof raw !== 'string') return { ok: false, message: `输入「${label}」必须是文本` };
      if (raw.includes('\0')) return { ok: false, message: `输入「${label}」包含非法字符` };
      return { ok: true, value: raw };
    }
    case 'integer': {
      let parsed: number | undefined;
      if (typeof raw === 'number') parsed = isInt32(raw) ? raw : undefined;
      else if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) {
        const value = Number(raw.trim());
        parsed = isInt32(value) ? value : undefined;
      }
      return parsed === undefined
        ? { ok: false, message: `输入「${label}」必须是 32 位整数` }
        : { ok: true, value: parsed };
    }
    case 'decimal': {
      const text =
        typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
      return DECIMAL_RE.test(text)
        ? { ok: true, value: text }
        : { ok: false, message: `输入「${label}」必须是合法小数（最多 18 位整数、6 位小数）` };
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return { ok: true, value: raw };
      if (raw === 'true') return { ok: true, value: true };
      if (raw === 'false') return { ok: true, value: false };
      return { ok: false, message: `输入「${label}」必须是布尔值` };
    }
    case 'date': {
      if (typeof raw !== 'string' || !isValidDateText(raw.trim())) {
        return { ok: false, message: `输入「${label}」必须是 YYYY-MM-DD 有效日期` };
      }
      return { ok: true, value: raw.trim() };
    }
    case 'enum': {
      if (typeof raw !== 'string' || !(input.options ?? []).includes(raw)) {
        return { ok: false, message: `输入「${label}」取值不在允许范围内` };
      }
      return { ok: true, value: raw };
    }
    case 'record': {
      const id = parsePositiveId(raw);
      if (id === undefined) return { ok: false, message: `输入「${label}」必须是有效的记录 ID` };
      return { ok: true, value: id };
    }
    default:
      return { ok: false, message: `输入「${label}」类型不支持` };
  }
}

/** 编译器 / 默认值 / 字面量校验：值必须符合类型规格；null 仅在不要求时另行处理。 */
export function matchesAppBuilderTypeSpec(
  spec: AppBuilderComparableTypeSpec,
  raw: unknown,
  options: { allowNull?: boolean } = {},
): boolean {
  if (raw === null) return options.allowNull !== false;
  if (raw === undefined) return false;
  switch (spec.type) {
    case 'text':
      return typeof raw === 'string' && !raw.includes('\0');
    case 'integer':
      return (
        (typeof raw === 'number' && isInt32(raw)) ||
        (typeof raw === 'string' &&
          /^-?\d+$/.test(raw.trim()) &&
          (() => {
            const value = Number(raw.trim());
            return isInt32(value);
          })())
      );
    case 'decimal': {
      const text =
        typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
      return DECIMAL_RE.test(text);
    }
    case 'boolean':
      return typeof raw === 'boolean';
    case 'date':
      return typeof raw === 'string' && isValidDateText(raw);
    case 'enum':
      return typeof raw === 'string' && (spec.options ?? []).includes(raw);
    case 'record':
      return parsePositiveId(raw) !== undefined;
    default:
      return false;
  }
}

export function hasAppBuilderActionValue(value: AppBuilderDynamicValue | undefined): boolean {
  if (value === undefined || value === null) return false;
  if (typeof value === 'string' && value.trim() === '') return false;
  return true;
}

/** 源值类型能否写入目标字段类型（含枚举选项与关联目标模型）。 */
export function isAppBuilderTypeCompatible(
  target: AppBuilderComparableTypeSpec,
  source: AppBuilderComparableTypeSpec,
): boolean {
  if (target.type !== source.type) return false;
  if (target.type === 'record') return Boolean(target.model) && target.model === source.model;
  if (target.type === 'enum') {
    const targetOptions = new Set(target.options ?? []);
    return (source.options ?? []).every((option) => targetOptions.has(option));
  }
  return true;
}

function comparableValue(spec: AppBuilderComparableTypeSpec, value: AppBuilderDynamicValue): unknown {
  if (value === null) return null;
  if (spec.type === 'integer' || spec.type === 'record') return Number(value);
  if (spec.type === 'decimal') return Number(value);
  if (spec.type === 'boolean') return value;
  return typeof value === 'string' ? value : String(value);
}

function valuesEqual(spec: AppBuilderComparableTypeSpec, left: unknown, right: unknown): boolean {
  if (left === null || right === null) return left === right;
  return (
    comparableValue(spec, left as AppBuilderDynamicValue) === comparableValue(spec, right as AppBuilderDynamicValue)
  );
}

export function isOrderedComparableType(type: AppBuilderComparableType): boolean {
  return type === 'text' || type === 'integer' || type === 'decimal' || type === 'date';
}

export function validateActionConditionValue(
  spec: AppBuilderComparableTypeSpec,
  operator: AppBuilderActionConditionOperator,
  value: unknown,
): string | null {
  if (operator === 'is_empty' || operator === 'is_not_empty') {
    return value === undefined ? null : '空值判断不需要填写比较值';
  }
  if (operator === 'in' || operator === 'not_in') {
    if (!Array.isArray(value) || value.length === 0) return '集合比较需要填写至少一个比较值';
    if (!value.every((item) => matchesAppBuilderTypeSpec(spec, item, { allowNull: false }))) {
      return '集合比较值与字段类型不匹配';
    }
    return null;
  }
  if (value === undefined) return '条件需要填写比较值';
  if (operator === 'contains') {
    if (spec.type !== 'text' && spec.type !== 'enum') return '包含比较只支持文本或枚举';
    if (typeof value !== 'string') return '包含比较值必须是文本';
    return null;
  }
  if (['gt', 'gte', 'lt', 'lte'].includes(operator) && !isOrderedComparableType(spec.type)) {
    return '该类型不支持大小比较';
  }
  if (!matchesAppBuilderTypeSpec(spec, value, { allowNull: false })) return '比较值与字段类型不匹配';
  return null;
}

/** 执行步骤 / 输入条件判断（确定性，无脚本）。 */
export function evaluateAppBuilderActionCondition(
  spec: AppBuilderComparableTypeSpec,
  condition: Pick<AppBuilderActionCondition, 'operator'>,
  leftValue: AppBuilderDynamicValue | undefined,
  rightValue: unknown,
): boolean {
  const left = leftValue === undefined ? null : leftValue;
  const operator = condition.operator;
  if (operator === 'is_empty') return !hasAppBuilderActionValue(left);
  if (operator === 'is_not_empty') return hasAppBuilderActionValue(left);
  if (left === null) {
    if (operator === 'eq') return rightValue === null;
    if (operator === 'ne') return rightValue !== null;
    return false;
  }
  if (operator === 'eq') return valuesEqual(spec, left, rightValue);
  if (operator === 'ne') return !valuesEqual(spec, left, rightValue);
  if (operator === 'in') return Array.isArray(rightValue) && rightValue.some((item) => valuesEqual(spec, left, item));
  if (operator === 'not_in')
    return Array.isArray(rightValue) && !rightValue.some((item) => valuesEqual(spec, left, item));
  if (operator === 'contains') {
    const needle =
      typeof rightValue === 'string' || typeof rightValue === 'number' || typeof rightValue === 'boolean'
        ? String(rightValue)
        : '';
    return String(left).includes(needle);
  }
  const leftCmp = comparableValue(spec, left);
  const rightCmp = comparableValue(spec, rightValue as AppBuilderDynamicValue);
  if (typeof leftCmp === 'number' && typeof rightCmp === 'number') {
    if (Number.isNaN(leftCmp) || Number.isNaN(rightCmp)) return false;
  }
  if (operator === 'gt') return (leftCmp as never) > (rightCmp as never);
  if (operator === 'gte') return (leftCmp as never) >= (rightCmp as never);
  if (operator === 'lt') return (leftCmp as never) < (rightCmp as never);
  if (operator === 'lte') return (leftCmp as never) <= (rightCmp as never);
  return false;
}

export interface AppBuilderApprovalProtection {
  readonly fields: Map<string, Set<string>>;
  readonly archiveModels: Set<string>;
}

function resolveActionInputModel(action: Pick<AppBuilderAction, 'inputs'>, key: string): string | undefined {
  const input = action.inputs.find((item) => item.key === key);
  return input?.type === 'record' ? input.model : undefined;
}

export function resolveActionStepCreateModel(
  action: Pick<AppBuilderAction, 'steps'>,
  stepKey: string,
): string | undefined {
  const step = action.steps.find((item) => item.key === stepKey);
  return step?.kind === 'create' ? step.model : undefined;
}

/** 解析现有记录目标模型：update / archive / relate 的 source 只允许 main 或 record 输入。 */
export function resolveActionExistingRefModel(
  action: Pick<AppBuilderAction, 'inputs'>,
  ownerModelKey: string,
  ref: AppBuilderRecordRef,
): string | undefined {
  if (ref.kind === 'main') return ownerModelKey;
  if (ref.kind === 'input') return resolveActionInputModel(action, ref.key);
  return undefined;
}

export function resolveActionAnyRefModel(
  action: Pick<AppBuilderAction, 'inputs' | 'steps'>,
  ownerModelKey: string,
  ref: AppBuilderRecordRef,
): string | undefined {
  if (ref.kind === 'main') return ownerModelKey;
  if (ref.kind === 'input') return resolveActionInputModel(action, ref.key);
  return resolveActionStepCreateModel(action, ref.step);
}

/**
 * 审批动作保护的字段 / 归档操作：任何非立即执行动作写入的目标字段（update / relate）
 * 都必须只能经审批路径修改；普通编辑与立即执行动作不得绕过。
 */
export function collectAppBuilderActionApprovalProtection(
  models: readonly Pick<AppBuilderModel, 'key' | 'actions'>[],
): AppBuilderApprovalProtection {
  const fields = new Map<string, Set<string>>();
  const archiveModels = new Set<string>();
  const addField = (modelKey: string, fieldKey: string) => {
    const set = fields.get(modelKey) ?? new Set<string>();
    set.add(fieldKey);
    fields.set(modelKey, set);
  };
  for (const model of models) {
    for (const action of model.actions) {
      if (action.mode === 'immediate') continue;
      for (const step of action.steps) {
        if (step.kind === 'create') continue;
        if (step.kind === 'update') {
          const targetModel = resolveActionExistingRefModel(action, model.key, step.target);
          if (targetModel) for (const field of Object.keys(step.values)) addField(targetModel, field);
        } else if (step.kind === 'relate') {
          const sourceModel = resolveActionExistingRefModel(action, model.key, step.source);
          if (sourceModel) addField(sourceModel, step.field);
        } else if (step.kind === 'archive') {
          const targetModel = resolveActionExistingRefModel(action, model.key, step.target);
          if (targetModel) archiveModels.add(targetModel);
        }
      }
    }
  }
  return { fields, archiveModels };
}

export function isActionStepConditional(step: Pick<AppBuilderActionStep, 'when'>): boolean {
  return Boolean(step.when?.length);
}
