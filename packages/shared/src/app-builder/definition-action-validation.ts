import {
  APP_BUILDER_ACTION_CONDITION_OPERATORS,
  APP_BUILDER_LIMITS,
  type AppBuilderActionConditionOperator,
} from './constants';
import {
  appBuilderActionInputTypeSpec,
  appBuilderFieldTypeSpec,
  collectAppBuilderActionApprovalProtection,
  isActionStepConditional,
  isAppBuilderTypeCompatible,
  matchesAppBuilderTypeSpec,
  validateActionConditionValue,
  type AppBuilderComparableTypeSpec,
} from './action-rules';
import type {
  AppBuilderAction,
  AppBuilderActionInput,
  AppBuilderActionStep,
  AppBuilderActionValue,
  AppBuilderDefinition,
  AppBuilderField,
  AppBuilderModel,
  AppBuilderRecordRef,
} from './definition';
import type { AppBuilderDefinitionIssue } from './definition-compiler';
import { pushDuplicateIssues } from './definition-page-validation';

function anyPolicyGrants(
  model: Pick<AppBuilderModel, 'policies'>,
  operation: 'read' | 'create' | 'update' | 'archive' | 'approve',
  fields?: readonly string[],
): boolean {
  return model.policies.some(
    (policy) =>
      policy.operations.includes(operation) && (!fields || fields.every((field) => policy.writeFields.includes(field))),
  );
}

function anyPolicyReadsField(model: Pick<AppBuilderModel, 'policies'>, fieldKey: string): boolean {
  return model.policies.some((policy) => policy.operations.includes('read') && policy.readFields.includes(fieldKey));
}

interface ActionValidationContext {
  readonly definition: AppBuilderDefinition;
  readonly model: AppBuilderModel;
  readonly modelIndex: number;
  readonly modelsByKey: ReadonlyMap<string, AppBuilderModel>;
  readonly inputsByKey: ReadonlyMap<string, AppBuilderActionInput>;
  readonly stepsByKey: ReadonlyMap<string, AppBuilderActionStep>;
  readonly actionPath: string;
  readonly action: AppBuilderAction;
  readonly issues: AppBuilderDefinitionIssue[];
}

function findField(model: AppBuilderModel | undefined, key: string): AppBuilderField | undefined {
  return model?.fields.find((field) => field.key === key);
}

function validateActionInputs(
  action: AppBuilderAction,
  actionPath: string,
  modelsByKey: ReadonlyMap<string, AppBuilderModel>,
  issues: AppBuilderDefinitionIssue[],
): Map<string, AppBuilderActionInput> {
  const inputs = new Map<string, AppBuilderActionInput>();
  for (const [inputIndex, input] of action.inputs.entries()) {
    const inputPath = `${actionPath}.inputs[${inputIndex}]`;
    if (inputs.has(input.key)) {
      issues.push({
        path: `${inputPath}.key`,
        code: 'duplicate_action_input_key',
        message: `动作输入「${input.key}」重复`,
      });
    }
    inputs.set(input.key, input);
    if (input.type === 'enum') {
      if (!input.options?.length) {
        issues.push({
          path: `${inputPath}.options`,
          code: 'action_input_enum_options_required',
          message: '枚举动作输入至少需要一个选项',
        });
      } else {
        pushDuplicateIssues(
          input.options,
          `${inputPath}.options`,
          'duplicate_action_input_option',
          '动作输入选项',
          issues,
        );
      }
    } else if (input.options) {
      issues.push({
        path: `${inputPath}.options`,
        code: 'action_input_options_not_allowed',
        message: '只有枚举动作输入可以声明 options',
      });
    }
    if (input.type === 'record') {
      if (!input.model) {
        issues.push({
          path: `${inputPath}.model`,
          code: 'action_input_model_required',
          message: 'record 类型动作输入必须声明目标模型',
        });
      } else if (!modelsByKey.has(input.model)) {
        issues.push({
          path: `${inputPath}.model`,
          code: 'unknown_action_input_model',
          message: `动作输入引用的模型「${input.model}」不存在`,
        });
      }
    } else if (input.model) {
      issues.push({
        path: `${inputPath}.model`,
        code: 'action_input_model_not_allowed',
        message: '只有 record 类型动作输入可以声明 model',
      });
    }
    if (
      input.defaultValue !== undefined &&
      !matchesAppBuilderTypeSpec(appBuilderActionInputTypeSpec(input), input.defaultValue, { allowNull: true })
    ) {
      issues.push({
        path: `${inputPath}.defaultValue`,
        code: 'invalid_action_input_default',
        message: `动作输入「${input.label}」的默认值与类型不匹配`,
      });
    }
  }
  return inputs;
}

function resolveExistingRefModel(
  ctx: ActionValidationContext,
  ref: AppBuilderRecordRef,
  path: string,
): string | undefined {
  if (ref.kind === 'main') return ctx.model.key;
  if (ref.kind === 'step') {
    ctx.issues.push({
      path,
      code: 'action_step_target_step_not_allowed',
      message: '更新、归档或关联赋值的源记录必须引用主记录或输入记录，并冻结记录修订号',
    });
    return undefined;
  }
  const input = ctx.inputsByKey.get(ref.key);
  if (!input) {
    ctx.issues.push({
      path: `${path}.key`,
      code: 'unknown_action_step_input',
      message: `记录引用引用的动作输入「${ref.key}」不存在`,
    });
    return undefined;
  }
  if (input.type !== 'record') {
    ctx.issues.push({
      path: `${path}.key`,
      code: 'action_record_ref_input_not_record',
      message: `动作输入「${input.label}」不是记录引用类型`,
    });
    return undefined;
  }
  if (!input.model || !ctx.modelsByKey.has(input.model)) {
    return undefined;
  }
  return input.model;
}

function resolveAnyRefModel(
  ctx: ActionValidationContext,
  ref: AppBuilderRecordRef,
  path: string,
  stepIndex: number,
): string | undefined {
  if (ref.kind !== 'step') return resolveExistingRefModel(ctx, ref, path);
  const referenced = ctx.stepsByKey.get(ref.step);
  const referencedIndex = ctx.action.steps.findIndex((step) => step.key === ref.step);
  if (!referenced) {
    ctx.issues.push({
      path: `${path}.step`,
      code: 'unknown_action_step_reference',
      message: `关联目标引用的步骤「${ref.step}」不存在`,
    });
    return undefined;
  }
  if (referencedIndex >= stepIndex) {
    ctx.issues.push({
      path: `${path}.step`,
      code: 'action_step_reference_not_previous',
      message: `只能引用排在当前步骤之前的步骤「${ref.step}」`,
    });
    return undefined;
  }
  if (referenced.kind !== 'create') {
    ctx.issues.push({
      path: `${path}.step`,
      code: 'action_step_reference_not_create',
      message: `步骤引用「${ref.step}」必须是创建记录的步骤`,
    });
    return undefined;
  }
  if (isActionStepConditional(referenced)) {
    ctx.issues.push({
      path: `${path}.step`,
      code: 'action_step_conditional_reference',
      message: `被引用的创建步骤「${ref.step}」不能配置执行条件`,
    });
  }
  return referenced.model;
}

function validateValueExpressionValue(
  ctx: ActionValidationContext,
  targetField: AppBuilderField,
  value: AppBuilderActionValue,
  path: string,
  stepIndex: number,
): void {
  const targetSpec = appBuilderFieldTypeSpec(targetField);
  const mismatch = (message: string) => ctx.issues.push({ path, code: 'action_step_value_type_mismatch', message });
  if (value.kind === 'literal') {
    if (!matchesAppBuilderTypeSpec(targetSpec, value.value, { allowNull: true })) {
      mismatch(`字面量「${String(value.value)}」与字段「${targetField.label}」类型不匹配`);
    }
    return;
  }
  if (value.kind === 'main_record') {
    if (targetField.type !== 'relation' || targetField.targetModel !== ctx.model.key) {
      mismatch(`主记录引用只能写入指向模型「${ctx.model.label}」的关联字段`);
    }
    return;
  }
  if (value.kind === 'input' || value.kind === 'input_record') {
    const input = ctx.inputsByKey.get(value.key);
    if (!input) {
      ctx.issues.push({
        path,
        code: 'unknown_action_step_input',
        message: `值引用引用的动作输入「${value.key}」不存在`,
      });
      return;
    }
    if (value.kind === 'input_record') {
      if (input.type !== 'record') {
        ctx.issues.push({
          path,
          code: 'action_record_ref_input_not_record',
          message: `动作输入「${input.label}」不是记录引用类型`,
        });
      } else if (targetSpec.type !== 'record' || targetField.targetModel !== input.model) {
        mismatch(`输入记录「${input.label}」与关联字段「${targetField.label}」目标模型不一致`);
      }
      return;
    }
    const compatible = isAppBuilderTypeCompatible(targetSpec, appBuilderActionInputTypeSpec(input));
    if (!compatible) {
      mismatch(`动作输入「${input.label}」与字段「${targetField.label}」类型不匹配`);
    }
    return;
  }
  if (value.kind === 'main_field') {
    const mainField = findField(ctx.model, value.field);
    if (!mainField) {
      ctx.issues.push({
        path: `${path}.field`,
        code: 'unknown_action_main_field',
        message: `主模型字段「${value.field}」不存在`,
      });
      return;
    }
    if (!anyPolicyReadsField(ctx.model, value.field)) {
      ctx.issues.push({
        path: `${path}.field`,
        code: 'action_main_field_not_readable',
        message: `主模型字段「${mainField.label}」没有任何角色的读取权限`,
      });
    }
    if (!isAppBuilderTypeCompatible(targetSpec, appBuilderFieldTypeSpec(mainField))) {
      mismatch(`主模型字段「${mainField.label}」与字段「${targetField.label}」类型不匹配`);
    }
    return;
  }
  if (value.kind === 'step_record') {
    const referenced = ctx.stepsByKey.get(value.step);
    const referencedIndex = ctx.action.steps.findIndex((step) => step.key === value.step);
    if (!referenced) {
      ctx.issues.push({
        path: `${path}.step`,
        code: 'unknown_action_step_reference',
        message: `值引用的步骤「${value.step}」不存在`,
      });
      return;
    }
    if (referencedIndex >= stepIndex) {
      ctx.issues.push({
        path: `${path}.step`,
        code: 'action_step_reference_not_previous',
        message: `只能引用排在当前步骤之前的步骤「${value.step}」`,
      });
      return;
    }
    if (referenced.kind !== 'create') {
      ctx.issues.push({
        path: `${path}.step`,
        code: 'action_step_reference_not_create',
        message: `步骤引用「${value.step}」必须是创建记录的步骤`,
      });
      return;
    }
    if (isActionStepConditional(referenced)) {
      ctx.issues.push({
        path: `${path}.step`,
        code: 'action_step_conditional_reference',
        message: `被引用的创建步骤「${value.step}」不能配置执行条件`,
      });
    }
    if (targetSpec.type !== 'record' || targetField.targetModel !== referenced.model) {
      mismatch(`步骤「${value.step}」创建的记录模型与关联字段「${targetField.label}」不一致`);
    }
    return;
  }
}

function validateStepConditions(ctx: ActionValidationContext, step: AppBuilderActionStep, stepIndex: number): void {
  if (!step.when?.length) return;
  for (const [conditionIndex, condition] of step.when.entries()) {
    const conditionPath = `${ctx.actionPath}.steps[${stepIndex}].when[${conditionIndex}]`;
    let spec: AppBuilderComparableTypeSpec | undefined;
    if (condition.source === 'input') {
      const input = ctx.inputsByKey.get(condition.key);
      if (!input) {
        ctx.issues.push({
          path: `${conditionPath}.key`,
          code: 'unknown_action_condition_input',
          message: `条件引用的动作输入「${condition.key}」不存在`,
        });
      } else {
        spec = appBuilderActionInputTypeSpec(input);
      }
    } else {
      const field = findField(ctx.model, condition.key);
      if (!field) {
        ctx.issues.push({
          path: `${conditionPath}.key`,
          code: 'unknown_action_condition_field',
          message: `条件引用的主模型字段「${condition.key}」不存在`,
        });
      } else {
        if (!anyPolicyReadsField(ctx.model, condition.key)) {
          ctx.issues.push({
            path: `${conditionPath}.key`,
            code: 'action_main_field_not_readable',
            message: `条件引用的主模型字段「${field.label}」没有任何角色的读取权限`,
          });
        }
        spec = appBuilderFieldTypeSpec(field);
      }
    }
    if (!spec) continue;
    const valueError = validateActionConditionValue(spec, condition.operator, condition.value);
    if (valueError) {
      ctx.issues.push({
        path: `${conditionPath}.value`,
        code: 'invalid_action_condition_value',
        message: valueError,
      });
    }
    if (!APP_BUILDER_ACTION_CONDITION_OPERATORS.includes(condition.operator as AppBuilderActionConditionOperator)) {
      ctx.issues.push({
        path: `${conditionPath}.operator`,
        code: 'action_condition_operator_not_allowed',
        message: `不支持的条件操作「${condition.operator}」`,
      });
    }
  }
}

function validateStepValues(
  ctx: ActionValidationContext,
  stepIndex: number,
  step: Extract<AppBuilderActionStep, { kind: 'create' | 'update' }>,
  targetModel: AppBuilderModel,
  targetPath: string,
  operation: 'create' | 'update',
): void {
  const entries = Object.entries(step.values);
  const stepPath = `${ctx.actionPath}.steps[${stepIndex}]`;
  if (entries.length > APP_BUILDER_LIMITS.actionValues) {
    ctx.issues.push({
      path: `${stepPath}.values`,
      code: 'action_step_values_limit',
      message: `单步写入字段数量不能超过 ${APP_BUILDER_LIMITS.actionValues}`,
    });
  }
  if (operation === 'update' && entries.length === 0) {
    ctx.issues.push({
      path: `${stepPath}.values`,
      code: 'action_update_values_required',
      message: '更新步骤至少需要写入一个字段',
    });
  }
  if (operation === 'create') {
    for (const field of targetModel.fields) {
      if (field.required && !Object.hasOwn(step.values, field.key)) {
        ctx.issues.push({
          path: `${stepPath}.values`,
          code: 'action_create_missing_required_field',
          message: `创建步骤「${step.key}」缺少必填字段「${field.label}」`,
        });
      }
    }
  }
  for (const [fieldKey, value] of entries) {
    const field = findField(targetModel, fieldKey);
    if (!field) {
      ctx.issues.push({
        path: `${stepPath}.values.${fieldKey}`,
        code: 'unknown_action_step_field',
        message: `模型「${targetModel.label}」不存在字段「${fieldKey}」`,
      });
      continue;
    }
    validateValueExpressionValue(ctx, field, value, `${stepPath}.values.${fieldKey}`, stepIndex);
    if (ctx.action.mode === 'immediate') {
      const protectedFields = collectAppBuilderActionApprovalProtection(ctx.definition.models).fields;
      if (protectedFields.get(targetModel.key)?.has(fieldKey)) {
        ctx.issues.push({
          path: `${stepPath}.values.${fieldKey}`,
          code: 'action_field_protected_by_approval',
          message: `字段「${field.label}」受审批动作保护，不能由立即执行动作修改`,
        });
      }
    }
  }
  const knownFieldKeys = entries.map(([key]) => key).filter((key) => findField(targetModel, key));
  if (knownFieldKeys.length > 0 || (operation === 'create' && entries.length === 0)) {
    if (!anyPolicyGrants(targetModel, operation, knownFieldKeys)) {
      ctx.issues.push({
        path: targetPath,
        code: 'action_permission_missing',
        message: `模型「${targetModel.label}」没有角色同时拥有${operation === 'create' ? '新增' : '更新'}操作与写入字段权限`,
      });
    }
  }
}

export function validateModelActions(input: {
  readonly definition: AppBuilderDefinition;
  readonly model: AppBuilderModel;
  readonly modelIndex: number;
  readonly modelsByKey: ReadonlyMap<string, AppBuilderModel>;
  readonly issues: AppBuilderDefinitionIssue[];
}): void {
  const { definition, model, modelIndex, modelsByKey, issues } = input;
  const modelPath = `models[${modelIndex}]`;
  const actionKeys = new Set<string>();
  for (const [actionIndex, action] of model.actions.entries()) {
    const actionPath = `${modelPath}.actions[${actionIndex}]`;
    if (actionKeys.has(action.key)) {
      issues.push({
        path: `${actionPath}.key`,
        code: 'duplicate_action_key',
        message: `动作键「${action.key}」重复`,
      });
    }
    actionKeys.add(action.key);

    if (action.mode === 'workflow' && action.workflowDefinitionId === undefined) {
      issues.push({
        path: `${actionPath}.workflowDefinitionId`,
        code: 'workflow_definition_required',
        message: '工作流审批动作必须绑定已发布的工作流',
      });
    }
    if (action.mode !== 'workflow' && action.workflowDefinitionId !== undefined) {
      issues.push({
        path: `${actionPath}.workflowDefinitionId`,
        code: 'workflow_definition_not_allowed',
        message: '只有工作流审批动作可以绑定 workflowDefinitionId',
      });
    }
    const inputsByKey = validateActionInputs(action, actionPath, modelsByKey, issues);
    if (action.steps.length === 0) {
      issues.push({
        path: `${actionPath}.steps`,
        code: 'action_steps_required',
        message: '业务动作至少需要配置一个写入步骤',
      });
    }
    const duplicateSteps = new Set<string>();
    for (const [stepIndex, step] of action.steps.entries()) {
      if (duplicateSteps.has(step.key)) {
        issues.push({
          path: `${actionPath}.steps[${stepIndex}].key`,
          code: 'duplicate_action_step_key',
          message: `步骤键「${step.key}」重复`,
        });
      }
      duplicateSteps.add(step.key);
    }
    const uniqueSteps = new Map<string, AppBuilderActionStep>();
    for (const step of action.steps) if (!uniqueSteps.has(step.key)) uniqueSteps.set(step.key, step);
    const ctx: ActionValidationContext = {
      definition,
      model,
      modelIndex,
      modelsByKey,
      inputsByKey,
      stepsByKey: uniqueSteps,
      actionPath,
      action,
      issues,
    };
    const touchedModels = new Set<string>([model.key]);
    for (const [stepIndex, step] of action.steps.entries()) {
      const stepPath = `${actionPath}.steps[${stepIndex}]`;
      validateStepConditions(ctx, step, stepIndex);
      if (step.kind === 'create') {
        const targetModel = modelsByKey.get(step.model);
        if (!targetModel) {
          issues.push({
            path: `${stepPath}.model`,
            code: 'unknown_action_step_model',
            message: `创建步骤引用的模型「${step.model}」不存在`,
          });
          continue;
        }
        touchedModels.add(targetModel.key);
        validateStepValues(ctx, stepIndex, step, targetModel, stepPath, 'create');
      } else if (step.kind === 'update') {
        const targetModelKey = resolveExistingRefModel(ctx, step.target, `${stepPath}.target`);
        const targetModel = targetModelKey ? modelsByKey.get(targetModelKey) : undefined;
        if (targetModel) {
          touchedModels.add(targetModel.key);
          validateStepValues(ctx, stepIndex, step, targetModel, `${stepPath}.target`, 'update');
        }
      } else if (step.kind === 'archive') {
        const targetModelKey = resolveExistingRefModel(ctx, step.target, `${stepPath}.target`);
        const targetModel = targetModelKey ? modelsByKey.get(targetModelKey) : undefined;
        if (!targetModel) continue;
        touchedModels.add(targetModel.key);
        if (!anyPolicyGrants(targetModel, 'archive')) {
          issues.push({
            path: `${stepPath}.target`,
            code: 'action_permission_missing',
            message: `模型「${targetModel.label}」没有角色拥有归档操作权限`,
          });
        }
        if (action.mode === 'immediate') {
          const protection = collectAppBuilderActionApprovalProtection(definition.models);
          if (protection.archiveModels.has(targetModel.key)) {
            issues.push({
              path: `${stepPath}.target`,
              code: 'action_archive_protected_by_approval',
              message: `模型「${targetModel.label}」的归档受审批动作保护，不能由立即执行动作归档`,
            });
          }
        }
      } else {
        const sourceModelKey = resolveExistingRefModel(ctx, step.source, `${stepPath}.source`);
        const sourceModel = sourceModelKey ? modelsByKey.get(sourceModelKey) : undefined;
        const targetModelKey = resolveAnyRefModel(ctx, step.target, `${stepPath}.target`, stepIndex);
        if (!sourceModel) continue;
        touchedModels.add(sourceModel.key);
        if (targetModelKey) touchedModels.add(targetModelKey);
        const field = findField(sourceModel, step.field);
        if (!field) {
          issues.push({
            path: `${stepPath}.field`,
            code: 'unknown_action_step_field',
            message: `模型「${sourceModel.label}」不存在字段「${step.field}」`,
          });
          continue;
        }
        if (field.type !== 'relation') {
          issues.push({
            path: `${stepPath}.field`,
            code: 'action_relate_field_not_relation',
            message: `字段「${field.label}」不是关联字段，不能用于关联赋值`,
          });
          continue;
        }
        if (targetModelKey && field.targetModel !== targetModelKey) {
          issues.push({
            path: `${stepPath}.target`,
            code: 'action_relate_target_model_mismatch',
            message: `关联字段「${field.label}」指向模型「${field.targetModel ?? ''}」，与赋值目标模型不一致`,
          });
        }
        if (!anyPolicyGrants(sourceModel, 'update', [step.field])) {
          issues.push({
            path: `${stepPath}.field`,
            code: 'action_permission_missing',
            message: `模型「${sourceModel.label}」没有角色拥有更新操作与字段「${field.label}」写入权限`,
          });
        }
        if (action.mode === 'immediate') {
          const protection = collectAppBuilderActionApprovalProtection(definition.models);
          if (protection.fields.get(sourceModel.key)?.has(step.field)) {
            issues.push({
              path: `${stepPath}.field`,
              code: 'action_field_protected_by_approval',
              message: `字段「${field.label}」受审批动作保护，不能由立即执行动作修改`,
            });
          }
        }
      }
    }
    if (action.mode !== 'immediate') {
      for (const modelKey of touchedModels) {
        const touched = modelsByKey.get(modelKey);
        if (!touched) continue;
        if (!anyPolicyGrants(touched, 'approve')) {
          issues.push({
            path: `${actionPath}.mode`,
            code: 'action_approval_permission_missing',
            message: `审批动作涉及模型「${touched.label}」，但没有任何角色拥有审批操作权限`,
          });
        }
      }
    }
  }
}
