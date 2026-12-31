/**
 * 业务动作规划器：在单个已开启 fence 的事务内校验动作定义、输入、条件、目标记录范围与字段权限，
 * 解析出带明确目标和修订号的冻结执行计划。不执行任何业务写入。
 */
import { HTTPException } from 'hono/http-exception';
import type {
  AppBuilderAction,
  AppBuilderActionCondition,
  AppBuilderActionInput,
  AppBuilderActionValue,
  AppBuilderDynamicValue,
  AppBuilderFrozenPlan,
  AppBuilderFrozenStep,
  AppBuilderFrozenValue,
  AppBuilderRecordRef,
  AppBuilderRecordValues,
} from '@zenith/shared/app-builder';
import {
  appBuilderActionInputTypeSpec,
  appBuilderFieldTypeSpec,
  collectAppBuilderActionApprovalProtection,
  evaluateAppBuilderActionCondition,
  hasAppBuilderActionValue,
  parseAppBuilderActionInputValue,
} from '@zenith/shared/app-builder';
import type { AppBuilderCompiledField, AppBuilderCompiledModel } from '../../db/schema/app-builder';
import type { AppBuilderTransactionContext } from './app-builder.service';
import {
  canReadFieldOnRow,
  canWriteFieldOnRow,
  coerceFieldWriteValue,
  findCompiledField,
} from './app-builder-authorization';
import {
  allFieldValues,
  normalizeDecimalString,
  operationScopePredicateSql,
  rowScopeMetaOf,
  type AppBuilderRawRecordRow,
} from './app-builder-runtime-sql';
import { assertOperationGranted, assertRelationTargetAllowed, loadRawRecordRow } from './app-builder-runtime-helpers';

const OPERATION_LABELS = { create: '新增', update: '更新', archive: '归档', read: '读取' } as const;

export interface PlannedAppBuilderAction {
  readonly action: AppBuilderAction;
  readonly plan: AppBuilderFrozenPlan;
  readonly mainRow: AppBuilderRawRecordRow;
}

type RowMeta = { ownerId: number; departmentId: number | null };

interface StepRecordInfo {
  readonly kind: AppBuilderFrozenStep['kind'];
  readonly model: string;
  readonly conditional: boolean;
}

function normalizeActionInputs(
  action: AppBuilderAction,
  rawInputs: AppBuilderRecordValues,
): Record<string, AppBuilderDynamicValue> {
  const declared = new Set(action.inputs.map((input) => input.key));
  for (const key of Object.keys(rawInputs)) {
    if (!declared.has(key)) throw new HTTPException(400, { message: `动作不包含输入「${key}」` });
  }
  const values: Record<string, AppBuilderDynamicValue> = {};
  for (const input of action.inputs) {
    const supplied = Object.hasOwn(rawInputs, input.key) ? rawInputs[input.key] : undefined;
    const raw = supplied === undefined ? input.defaultValue : supplied;
    const parsed = parseAppBuilderActionInputValue(input, raw);
    if (!parsed.ok) throw new HTTPException(400, { message: parsed.message });
    if (input.required && !hasAppBuilderActionValue(parsed.value)) {
      throw new HTTPException(400, { message: `请填写「${input.label}」` });
    }
    values[input.key] = parsed.value;
  }
  return values;
}

function hasInputValue(
  condition: AppBuilderActionCondition,
  spec: ReturnType<typeof appBuilderActionInputTypeSpec>,
  left: AppBuilderDynamicValue,
): boolean {
  return evaluateAppBuilderActionCondition(spec, condition, left, condition.value);
}

async function validateRecordInputs(
  ctx: AppBuilderTransactionContext,
  action: AppBuilderAction,
  inputs: Readonly<Record<string, AppBuilderDynamicValue>>,
): Promise<void> {
  for (const input of action.inputs) {
    if (input.type !== 'record' || !input.model) continue;
    const id = inputs[input.key];
    if (id === null || id === undefined) continue;
    const targetModel = ctx.modelsByKey.get(input.model);
    if (!targetModel) throw new HTTPException(400, { message: `输入「${input.label}」目标模型不存在` });
    assertOperationGranted(targetModel, ctx.actor, 'read');
    const predicate = operationScopePredicateSql(targetModel, ctx.actor, 'read', ctx.departmentId);
    await loadRawRecordRow(ctx.tx, ctx, targetModel, Number(id), {
      predicate,
      notFoundMessage: `输入「${input.label}」引用的记录不存在或无权访问`,
    });
  }
}

function actionProtection(models: ReadonlyMap<string, AppBuilderCompiledModel>) {
  return collectAppBuilderActionApprovalProtection([...models.values()]);
}

function protectedFieldBlocked(
  ctx: AppBuilderTransactionContext,
  action: AppBuilderAction,
  targetModel: AppBuilderCompiledModel,
  field: AppBuilderCompiledField,
  previous: AppBuilderDynamicValue | undefined,
  next: AppBuilderFrozenValue | undefined,
): boolean {
  if (action.mode !== 'immediate') return false;
  const protection = actionProtection(ctx.modelsByKey);
  if (!protection.fields.get(targetModel.key)?.has(field.key)) return false;
  if (previous === undefined || next === undefined) return true;
  if (typeof next === 'object' && next !== null) return true;
  if (field.type === 'decimal') {
    return normalizeDecimalString(previous) !== normalizeDecimalString(next);
  }
  return (previous ?? null) !== (next ?? null);
}

async function resolveTargetRow(
  ctx: AppBuilderTransactionContext,
  targetModel: AppBuilderCompiledModel,
  recordId: number,
  operation: 'update' | 'archive',
): Promise<AppBuilderRawRecordRow> {
  assertOperationGranted(targetModel, ctx.actor, operation);
  const predicate = operationScopePredicateSql(targetModel, ctx.actor, operation, ctx.departmentId);
  return loadRawRecordRow(ctx.tx, ctx, targetModel, recordId, {
    predicate,
    lock: true,
    notFoundMessage: `目标记录不存在或无权${OPERATION_LABELS[operation]}`,
  });
}

async function resolveExistingRef(
  ctx: AppBuilderTransactionContext,
  mainModel: AppBuilderCompiledModel,
  mainRecordId: number,
  action: AppBuilderAction,
  ref: AppBuilderRecordRef,
  inputs: Readonly<Record<string, AppBuilderDynamicValue>>,
): Promise<{ model: AppBuilderCompiledModel; recordId: number }> {
  if (ref.kind === 'main') return { model: mainModel, recordId: mainRecordId };
  if (ref.kind === 'step') {
    throw new HTTPException(400, { message: '更新或归档目标不能引用尚未创建成功的步骤记录' });
  }
  const input = action.inputs.find((item) => item.key === ref.key);
  if (!input || input.type !== 'record' || !input.model) {
    throw new HTTPException(400, { message: `记录引用需要 record 类型动作输入「${ref.key}」` });
  }
  const value = inputs[ref.key];
  if (value === null || value === undefined) {
    throw new HTTPException(400, { message: `请填写「${input.label}」` });
  }
  const model = ctx.modelsByKey.get(input.model);
  if (!model) throw new HTTPException(400, { message: `输入「${input.label}」目标模型不存在` });
  return { model, recordId: Number(value) };
}

function inputByKey(action: AppBuilderAction, key: string): AppBuilderActionInput {
  const input = action.inputs.find((item) => item.key === key);
  if (!input) throw new HTTPException(400, { message: `未知动作输入「${key}」` });
  return input;
}

async function resolveValueExpression(input: {
  ctx: AppBuilderTransactionContext;
  action: AppBuilderAction;
  mainModel: AppBuilderCompiledModel;
  mainRecordId: number;
  mainRowMeta: RowMeta;
  mainValues: Record<string, string | number | boolean | null>;
  inputs: Readonly<Record<string, AppBuilderDynamicValue>>;
  seenSteps: ReadonlyMap<string, StepRecordInfo>;
  targetModel: AppBuilderCompiledModel;
  targetField: AppBuilderCompiledField;
  expression: AppBuilderActionValue;
  existingValues?: Record<string, AppBuilderDynamicValue>;
  collectCreatedRefs: boolean;
}): Promise<AppBuilderFrozenValue> {
  const { ctx, action, mainModel, targetField, targetModel, expression } = input;
  const requireMainFieldReadable = (fieldKey: string): AppBuilderCompiledField => {
    const field = findCompiledField(mainModel, fieldKey);
    if (!field) throw new HTTPException(400, { message: `主模型字段「${fieldKey}」不存在` });
    if (!canReadFieldOnRow(mainModel, ctx.actor, ctx.departmentId, fieldKey, input.mainRowMeta)) {
      throw new HTTPException(403, { message: `当前角色无权读取主记录字段「${field.label}」` });
    }
    return field;
  };
  let value: AppBuilderFrozenValue;
  if (expression.kind === 'step_record') {
    const referenced = input.seenSteps.get(expression.step);
    if (!referenced || referenced.kind !== 'create') {
      throw new HTTPException(400, { message: `创建步骤记录「${expression.step}」尚未执行` });
    }
    if (referenced.conditional) {
      throw new HTTPException(400, { message: `创建步骤「${expression.step}」带条件，不能作为稳定记录引用` });
    }
    if (targetField.type !== 'relation' || targetField.targetModel !== referenced.model) {
      throw new HTTPException(400, { message: `步骤记录引用与字段「${targetField.label}」目标模型不一致` });
    }
    if (!input.collectCreatedRefs) {
      throw new HTTPException(400, { message: `字段「${targetField.label}」不能引用当前步骤创建结果` });
    }
    return { kind: 'step_record', step: expression.step };
  }
  const coerce = (raw: AppBuilderDynamicValue): string | number | boolean | null => {
    try {
      return coerceFieldWriteValue(targetField, raw);
    } catch (error) {
      if (error instanceof HTTPException) throw error;
      throw new HTTPException(400, { message: `字段「${targetField.label}」值类型不匹配` });
    }
  };
  if (expression.kind === 'literal') {
    value = coerce(expression.value);
  } else if (expression.kind === 'input') {
    const inputDef = inputByKey(action, expression.key);
    const raw = input.inputs[expression.key];
    if (raw === null || raw === undefined) value = null;
    else {
      if (targetField.type === 'relation') {
        if (inputDef.type !== 'record' || inputDef.model !== targetField.targetModel) {
          throw new HTTPException(400, {
            message: `输入「${inputDef.label}」与关联字段「${targetField.label}」不匹配`,
          });
        }
        value = Number(raw);
      } else {
        value = coerce(raw);
      }
    }
  } else if (expression.kind === 'main_field') {
    requireMainFieldReadable(expression.field);
    const raw = input.mainValues[expression.field];
    value = raw === undefined ? null : coerce(raw);
  } else if (expression.kind === 'main_record') {
    if (targetField.type !== 'relation' || targetField.targetModel !== mainModel.key) {
      throw new HTTPException(400, { message: `主记录引用与关联字段「${targetField.label}」不匹配` });
    }
    value = input.mainRecordId;
  } else if (expression.kind === 'input_record') {
    const inputDef = inputByKey(action, expression.key);
    if (inputDef.type !== 'record' || inputDef.model !== targetField.targetModel) {
      throw new HTTPException(400, {
        message: `输入记录「${inputDef.label}」与关联字段「${targetField.label}」不匹配`,
      });
    }
    const raw = input.inputs[expression.key];
    value = raw === null || raw === undefined ? null : Number(raw);
  } else {
    throw new HTTPException(400, { message: '不支持的动作值表达式' });
  }
  if (expression.kind !== 'literal' && targetField.type === 'relation' && value !== null) {
    if (!Number.isInteger(Number(value)) || Number(value) <= 0) {
      throw new HTTPException(400, { message: `字段「${targetField.label}」必须是关联记录 ID` });
    }
  }
  if (
    input.existingValues &&
    protectedFieldBlocked(ctx, action, targetModel, targetField, input.existingValues[targetField.key], value)
  ) {
    throw new HTTPException(403, {
      message: `字段「${targetField.label}」需通过审批动作修改，立即执行动作不允许改动`,
    });
  }
  return value;
}

async function prepareFrozenValues(input: {
  ctx: AppBuilderTransactionContext;
  action: AppBuilderAction;
  mainModel: AppBuilderCompiledModel;
  mainRecordId: number;
  mainRowMeta: RowMeta;
  mainValues: Record<string, string | number | boolean | null>;
  inputs: Readonly<Record<string, AppBuilderDynamicValue>>;
  seenSteps: ReadonlyMap<string, StepRecordInfo>;
  targetModel: AppBuilderCompiledModel;
  targetRowMeta: RowMeta;
  operation: 'create' | 'update';
  entries: Readonly<Record<string, AppBuilderActionValue>>;
  existingValues?: Record<string, AppBuilderDynamicValue>;
}): Promise<Record<string, AppBuilderFrozenValue>> {
  const { ctx, action, targetModel, operation, targetRowMeta } = input;
  const frozen: Record<string, AppBuilderFrozenValue> = {};
  for (const [fieldKey, expression] of Object.entries(input.entries)) {
    const targetField = findCompiledField(targetModel, fieldKey);
    if (!targetField)
      throw new HTTPException(400, { message: `模型「${targetModel.label}」不存在字段「${fieldKey}」` });
    if (!canWriteFieldOnRow(targetModel, ctx.actor, ctx.departmentId, operation, fieldKey, targetRowMeta)) {
      throw new HTTPException(403, { message: `当前角色无权写入字段「${targetField.label}」` });
    }
    const value = await resolveValueExpression({
      ctx,
      action,
      mainModel: input.mainModel,
      mainRecordId: input.mainRecordId,
      mainRowMeta: input.mainRowMeta,
      mainValues: input.mainValues,
      inputs: input.inputs,
      seenSteps: input.seenSteps,
      targetModel,
      targetField,
      expression,
      existingValues: input.existingValues,
      collectCreatedRefs: true,
    });
    if (targetField.type === 'relation') {
      if (typeof value === 'object' && value !== null) {
        // 步骤记录在同事务内创建，无需预先校验可读范围；模型一致性已由表达式校验保证。
      } else if (value !== null) {
        await assertRelationTargetAllowed(ctx.tx, ctx, targetField, Number(value), ctx.actor, ctx.departmentId);
      }
    }
    frozen[fieldKey] = value;
  }
  if (operation === 'create') {
    for (const field of targetModel.fields) {
      if (!field.required) continue;
      const value = frozen[field.key];
      if (value !== undefined && value !== null) continue;
      if (!canWriteFieldOnRow(targetModel, ctx.actor, ctx.departmentId, 'create', field.key, targetRowMeta)) {
        throw new HTTPException(403, { message: `当前角色无权写入必填字段「${field.label}」` });
      }
      throw new HTTPException(400, { message: `缺少必填字段「${field.label}」` });
    }
  }
  return frozen;
}

async function resolveStepTargetRecord(
  ctx: AppBuilderTransactionContext,
  mainModel: AppBuilderCompiledModel,
  mainRecordId: number,
  action: AppBuilderAction,
  ref: AppBuilderRecordRef,
  inputs: Readonly<Record<string, AppBuilderDynamicValue>>,
  seenSteps: ReadonlyMap<string, StepRecordInfo>,
): Promise<{ model: AppBuilderCompiledModel; recordId: number | null; stepKey?: string }> {
  if (ref.kind === 'step') {
    const referenced = seenSteps.get(ref.step);
    if (!referenced || referenced.kind !== 'create') {
      throw new HTTPException(400, { message: `关联目标引用的创建步骤「${ref.step}」无效` });
    }
    if (referenced.conditional) {
      throw new HTTPException(400, { message: `关联目标不能引用带条件的创建步骤「${ref.step}」` });
    }
    const model = ctx.modelsByKey.get(referenced.model);
    if (!model) throw new HTTPException(400, { message: `创建步骤模型「${referenced.model}」不存在` });
    return { model, recordId: null, stepKey: ref.step };
  }
  const resolved = await resolveExistingRef(ctx, mainModel, mainRecordId, action, ref, inputs);
  return { ...resolved, recordId: resolved.recordId };
}

function buildStepConditions(
  ctx: AppBuilderTransactionContext,
  mainModel: AppBuilderCompiledModel,
  action: AppBuilderAction,
  condition: readonly AppBuilderActionCondition[] | undefined,
  inputs: Readonly<Record<string, AppBuilderDynamicValue>>,
  mainRowMeta: RowMeta,
  mainValues: Record<string, string | number | boolean | null>,
): boolean {
  if (!condition?.length) return true;
  for (const entry of condition) {
    if (entry.source === 'input') {
      const inputDef = inputByKey(action, entry.key);
      const left = inputs[entry.key];
      if (left === undefined) return false;
      if (!hasInputValue(entry, appBuilderActionInputTypeSpec(inputDef), left)) return false;
    } else {
      const field = findCompiledField(mainModel, entry.key);
      if (!field) throw new HTTPException(400, { message: `条件字段「${entry.key}」不存在` });
      if (!canReadFieldOnRow(mainModel, ctx.actor, ctx.departmentId, entry.key, mainRowMeta)) {
        throw new HTTPException(403, { message: `当前角色无权读取主记录字段「${field.label}」` });
      }
      const left = mainValues[entry.key] ?? null;
      if (!hasInputValue(entry, appBuilderFieldTypeSpec(field), left)) return false;
    }
  }
  return true;
}

export async function planAppBuilderAction(input: {
  ctx: AppBuilderTransactionContext;
  model: AppBuilderCompiledModel;
  recordId: number;
  actionKey: string;
  expectedRevision: number;
  rawInputs: AppBuilderRecordValues;
}): Promise<PlannedAppBuilderAction> {
  const { ctx, model, recordId, expectedRevision, rawInputs } = input;
  const action = model.actions.find((item) => item.key === input.actionKey);
  if (!action) throw new HTTPException(404, { message: `动作「${input.actionKey}」不存在` });
  assertOperationGranted(model, ctx.actor, 'read');
  const mainPredicate = operationScopePredicateSql(model, ctx.actor, 'read', ctx.departmentId);
  const mainRow = await loadRawRecordRow(ctx.tx, ctx, model, recordId, {
    predicate: mainPredicate,
    lock: true,
  });
  if (Number(mainRow.revision) !== expectedRevision) {
    throw new HTTPException(409, { message: '记录已被更新，请刷新后重试' });
  }
  const mainRowMeta = rowScopeMetaOf(mainRow);
  const mainValues = allFieldValues(model, mainRow);

  const inputs = normalizeActionInputs(action, rawInputs);
  await validateRecordInputs(ctx, action, inputs);

  const planSteps: AppBuilderFrozenStep[] = [];
  const seenSteps = new Map<string, StepRecordInfo>();
  const createRowMeta: RowMeta = { ownerId: ctx.actor.userId, departmentId: ctx.departmentId };

  for (const step of action.steps) {
    const active = buildStepConditions(ctx, model, action, step.when, inputs, mainRowMeta, mainValues);
    const conditional = Boolean(step.when?.length);
    if (!active) {
      seenSteps.set(step.key, {
        kind: step.kind,
        model: step.kind === 'create' ? step.model : '',
        conditional,
      });
      continue;
    }
    if (step.kind === 'create') {
      const targetModel = ctx.modelsByKey.get(step.model);
      if (!targetModel) throw new HTTPException(400, { message: `模型「${step.model}」不存在` });
      assertOperationGranted(targetModel, ctx.actor, 'create');
      const values = await prepareFrozenValues({
        ctx,
        action,
        mainModel: model,
        mainRecordId: recordId,
        mainRowMeta,
        mainValues,
        inputs,
        seenSteps,
        targetModel,
        targetRowMeta: createRowMeta,
        operation: 'create',
        entries: step.values,
      });
      planSteps.push({ key: step.key, kind: 'create', model: targetModel.key, values });
      seenSteps.set(step.key, { kind: 'create', model: targetModel.key, conditional });
    } else if (step.kind === 'update') {
      const target = await resolveExistingRef(ctx, model, recordId, action, step.target, inputs);
      const row = await resolveTargetRow(ctx, target.model, target.recordId, 'update');
      const rowMeta = rowScopeMetaOf(row);
      const existingValues = allFieldValues(target.model, row);
      const values = await prepareFrozenValues({
        ctx,
        action,
        mainModel: model,
        mainRecordId: recordId,
        mainRowMeta,
        mainValues,
        inputs,
        seenSteps,
        targetModel: target.model,
        targetRowMeta: rowMeta,
        operation: 'update',
        entries: step.values,
        existingValues,
      });
      planSteps.push({
        key: step.key,
        kind: 'update',
        model: target.model.key,
        recordId: target.recordId,
        expectedRevision: Number(row.revision),
        values,
      });
      seenSteps.set(step.key, { kind: 'update', model: target.model.key, conditional });
    } else if (step.kind === 'archive') {
      const target = await resolveExistingRef(ctx, model, recordId, action, step.target, inputs);
      if (action.mode === 'immediate' && actionProtection(ctx.modelsByKey).archiveModels.has(target.model.key)) {
        throw new HTTPException(403, {
          message: `模型「${target.model.label}」的归档需通过审批动作执行`,
        });
      }
      const row = await resolveTargetRow(ctx, target.model, target.recordId, 'archive');
      planSteps.push({
        key: step.key,
        kind: 'archive',
        model: target.model.key,
        recordId: target.recordId,
        expectedRevision: Number(row.revision),
      });
      seenSteps.set(step.key, { kind: 'archive', model: target.model.key, conditional });
    } else {
      const source = await resolveExistingRef(ctx, model, recordId, action, step.source, inputs);
      const sourceRow = await resolveTargetRow(ctx, source.model, source.recordId, 'update');
      const sourceMeta = rowScopeMetaOf(sourceRow);
      const field = findCompiledField(source.model, step.field);
      if (!field || field.type !== 'relation' || !field.targetModel) {
        throw new HTTPException(400, { message: `字段「${step.field}」不是可用于关联赋值的关联字段` });
      }
      if (!canWriteFieldOnRow(source.model, ctx.actor, ctx.departmentId, 'update', field.key, sourceMeta)) {
        throw new HTTPException(403, { message: `当前角色无权写入字段「${field.label}」` });
      }
      const target = await resolveStepTargetRecord(ctx, model, recordId, action, step.target, inputs, seenSteps);
      if (target.model.key !== field.targetModel) {
        throw new HTTPException(400, {
          message: `关联字段「${field.label}」目标模型与赋值记录模型不一致`,
        });
      }
      let frozenTarget: Extract<AppBuilderFrozenStep, { kind: 'relate' }>['target'];
      if (target.recordId === null) {
        if (!target.stepKey) throw new HTTPException(400, { message: '关联赋值目标无效' });
        frozenTarget = { kind: 'step_record', step: target.stepKey };
      } else {
        await assertRelationTargetAllowed(ctx.tx, ctx, field, target.recordId, ctx.actor, ctx.departmentId);
        frozenTarget = { kind: 'record', recordId: target.recordId };
      }
      const previous = allFieldValues(source.model, sourceRow)[field.key] ?? null;
      const nextValue = frozenTarget.kind === 'record' ? frozenTarget.recordId : undefined;
      if (action.mode === 'immediate' && protectedFieldBlocked(ctx, action, source.model, field, previous, nextValue)) {
        throw new HTTPException(403, {
          message: `字段「${field.label}」需通过审批动作修改，立即执行动作不允许改动`,
        });
      }
      planSteps.push({
        key: step.key,
        kind: 'relate',
        model: source.model.key,
        recordId: source.recordId,
        expectedRevision: Number(sourceRow.revision),
        field: field.key,
        targetModel: target.model.key,
        target: frozenTarget,
      });
      seenSteps.set(step.key, { kind: 'relate', model: source.model.key, conditional });
    }
  }
  if (planSteps.length === 0) {
    throw new HTTPException(400, { message: '当前输入下没有可执行的写入步骤' });
  }
  const plan: AppBuilderFrozenPlan = {
    version: 1,
    action: { key: action.key, label: action.label, mode: action.mode },
    main: { model: model.key, recordId, revision: Number(mainRow.revision) },
    inputs,
    steps: planSteps,
  };
  return { action, plan, mainRow };
}
