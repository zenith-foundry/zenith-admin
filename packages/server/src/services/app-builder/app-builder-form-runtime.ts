import type { AppBuilderActionOutcome, AppBuilderFormSubmitInput } from '@zenith/shared/app-builder';
import { getRuntimeModel, withAppBuilderRuntimeTransaction } from './app-builder.service';
import { planAppBuilderFormSubmission } from './app-builder-form-rules';
import { assertOperationGranted, loadRawRecordRow } from './app-builder-runtime-helpers';
import { operationScopePredicateSql } from './app-builder-runtime-sql';
import {
  createAppBuilderRecordInContext,
  executeAppBuilderActionInContext,
  updateAppBuilderRecordInContext,
} from './app-builder-runtime.service';

/** 按已发布定义的表单提交：角色 / 页面 / 表单引用校验后复用运行时写入授权。 */
export async function submitAppBuilderForm(
  appId: number,
  formKey: string,
  input: AppBuilderFormSubmitInput,
): Promise<AppBuilderActionOutcome> {
  return withAppBuilderRuntimeTransaction(appId, async (ctx) => {
    const plan = planAppBuilderFormSubmission({
      definition: ctx.release.definition,
      formKey,
      pageKey: input.pageKey,
      actorRoles: ctx.actor.roles,
      values: input.values,
      recordId: input.recordId,
      expectedRevision: input.expectedRevision,
      context: input.context,
    });
    for (const check of plan.contextRecordChecks) {
      const targetModel = getRuntimeModel(ctx.modelsByKey, check.modelKey);
      assertOperationGranted(targetModel, ctx.actor, 'read');
      const predicate = operationScopePredicateSql(targetModel, ctx.actor, 'read', ctx.departmentId);
      await loadRawRecordRow(ctx.tx, ctx, targetModel, check.recordId, {
        predicate,
        notFoundMessage: `${check.label}不存在或当前账号无权访问`,
      });
    }
    const model = getRuntimeModel(ctx.modelsByKey, plan.form.model);
    if (plan.form.operation === 'create') {
      const record = await createAppBuilderRecordInContext(ctx, model, plan.values);
      return { record, change: null };
    }
    if (plan.form.operation === 'edit') {
      const record = await updateAppBuilderRecordInContext(ctx, model, plan.recordId!, {
        expectedRevision: plan.expectedRevision!,
        values: plan.values,
      });
      return { record, change: null };
    }
    return executeAppBuilderActionInContext(ctx, model, plan.recordId!, {
      action: plan.action!.key,
      expectedRevision: plan.expectedRevision!,
      values: plan.values,
    });
  });
}
