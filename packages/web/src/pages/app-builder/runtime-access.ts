import {
  collectAppBuilderActionApprovalProtection,
  type AppBuilderField,
  type AppBuilderModel,
  type AppBuilderPolicyOperation,
} from '@zenith/shared/app-builder';

export interface RuntimeAccess {
  readonly operations: ReadonlySet<AppBuilderPolicyOperation>;
  readonly readableFields: AppBuilderField[];
  readonly createFields: AppBuilderField[];
  readonly updateFields: AppBuilderField[];
}

/**
 * 运行时授权只看服务端按当前 actor 过滤后的模型策略（含 scope 命中结果），
 * 不在前端按角色码二次推断；策略为空即无任何运行时权限。
 */
export function resolveRuntimeAccess(
  model: AppBuilderModel,
  runtimeModels: readonly AppBuilderModel[] = [model],
): RuntimeAccess {
  const fieldKeys = new Set(model.fields.map((field) => field.key));
  const operations = new Set<AppBuilderPolicyOperation>();
  const readKeys = new Set<string>();
  const createKeys = new Set<string>();
  const updateKeys = new Set<string>();
  for (const policy of model.policies) {
    for (const operation of policy.operations) operations.add(operation);
    if (policy.operations.includes('read')) {
      for (const key of policy.readFields) if (fieldKeys.has(key)) readKeys.add(key);
    }
    if (policy.operations.includes('create')) {
      for (const key of policy.writeFields) if (fieldKeys.has(key)) createKeys.add(key);
    }
    if (policy.operations.includes('update')) {
      for (const key of policy.writeFields) if (fieldKeys.has(key)) updateKeys.add(key);
    }
  }
  const reserved =
    collectAppBuilderActionApprovalProtection(
      runtimeModels.some((item) => item.key === model.key) ? runtimeModels : [...runtimeModels, model],
    ).fields.get(model.key) ?? new Set<string>();
  return {
    operations,
    readableFields: model.fields.filter((field) => readKeys.has(field.key)),
    createFields: model.fields.filter((field) => createKeys.has(field.key)),
    updateFields: model.fields.filter(
      (field) => updateKeys.has(field.key) && readKeys.has(field.key) && !reserved.has(field.key),
    ),
  };
}
