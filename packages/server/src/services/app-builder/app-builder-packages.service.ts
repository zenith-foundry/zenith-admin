import { createHash } from 'node:crypto';
import { stableStringify } from '@zenith/shared/core';
import {
  APP_BUILDER_PACKAGE_FORMAT,
  APP_BUILDER_PACKAGE_VERSION,
  compileAppBuilderDefinition,
  type AppBuilderApp,
  type AppBuilderPackage,
  type AppBuilderPackageBindings,
  type AppBuilderPackageUpgradePreview,
  type ImportAppBuilderPackageInput,
  type StageAppBuilderPackageInput,
} from '@zenith/shared/app-builder';
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { appBuilderApps, appBuilderReleases, type AppBuilderAppRow } from '../../db/schema';
import type { DbTransaction } from '../../db/types';
import { currentUser } from '../../lib/context';
import { exactTenantCondition, getEffectiveTenantId, requireTenantScopeId } from '../../lib/tenant';
import { writeAppBuilderAudit } from './app-builder-audit';
import { appBuilderWorkflowBindingIssues } from './app-builder-workflow-definitions';
import { appBuilderRoleBindingIssues } from './app-builder-role-bindings';
import { loadActiveReleaseContext, loadVisibleAppRow, mapAppBuilderApp } from './app-builder.service';
import { validateAppBuilderDraftInTransaction } from './app-builder-publication.service';

const packageHash = (value: unknown) => createHash('sha256').update(stableStringify(value)).digest('hex');

export async function exportAppBuilderPackage(appId: number): Promise<AppBuilderPackage> {
  const tenantId = getEffectiveTenantId(currentUser());
  const [app] = await db
    .select({
      key: appBuilderApps.key,
      name: appBuilderApps.name,
      definition: appBuilderReleases.definition,
      publishedVersion: appBuilderReleases.version,
    })
    .from(appBuilderApps)
    .innerJoin(
      appBuilderReleases,
      and(
        eq(appBuilderReleases.appId, appBuilderApps.id),
        eq(appBuilderReleases.version, appBuilderApps.activeVersion),
        exactTenantCondition(appBuilderReleases.tenantId, tenantId),
      ),
    )
    .where(and(eq(appBuilderApps.id, appId), exactTenantCondition(appBuilderApps.tenantId, tenantId)));
  if (!app) throw new HTTPException(404, { message: '未找到已发布的应用版本' });
  return {
    key: app.key,
    name: app.name,
    definition: app.definition,
    format: APP_BUILDER_PACKAGE_FORMAT,
    version: APP_BUILDER_PACKAGE_VERSION,
    release: { version: app.publishedVersion, checksum: packageHash(app.definition) },
  };
}

async function bindAppBuilderPackage(tx: DbTransaction, tenantId: number | null, input: AppBuilderPackageBindings) {
  const definition = input.package.definition;
  const checksum = packageHash(definition);
  if (input.package.release && input.package.release.checksum !== checksum) {
    throw new HTTPException(422, { message: '应用包内容与源版本校验值不一致，请重新导出' });
  }
  const roleBindings = new Map(Object.entries(input.roleBindings ?? {}));
  const flowBindings = new Map(Object.entries(input.workflowBindings ?? {}));
  const workflowIds = new Set(
    definition.models.flatMap((model) =>
      model.actions.flatMap((action) =>
        action.workflowDefinitionId === undefined ? [] : [String(action.workflowDefinitionId)],
      ),
    ),
  );
  if (flowBindings.size !== workflowIds.size || [...workflowIds].some((id) => !flowBindings.has(id))) {
    throw new HTTPException(422, { message: '请为应用包中的每个工作流绑定目标环境中的已发布流程' });
  }
  const declaredRoles = new Set(definition.models.flatMap((model) => model.policies.map((policy) => policy.role)));
  if ([...roleBindings.keys()].some((role) => !declaredRoles.has(role))) {
    throw new HTTPException(422, { message: '角色映射包含应用包未声明的角色' });
  }
  const compiled = compileAppBuilderDefinition({
    ...definition,
    models: definition.models.map((model) => ({
      ...model,
      policies: model.policies.map((policy) => ({ ...policy, role: roleBindings.get(policy.role) ?? policy.role })),
      actions: model.actions.map((action) =>
        action.workflowDefinitionId === undefined
          ? action
          : {
              ...action,
              workflowDefinitionId: flowBindings.get(String(action.workflowDefinitionId)),
            },
      ),
    })),
  });
  if (!compiled.ok) {
    const issue = compiled.issues[0];
    throw new HTTPException(422, { message: `应用包定义无效：${issue?.path ?? ''} ${issue?.message ?? ''}` });
  }

  const issues = await appBuilderRoleBindingIssues(tx, compiled.definition, tenantId);
  issues.push(...(await appBuilderWorkflowBindingIssues(tx, compiled.definition, tenantId)));
  if (issues.length)
    throw new HTTPException(422, {
      message: issues
        .map((issue) => issue.message)
        .slice(0, 3)
        .join('。'),
    });
  return {
    definition: compiled.definition,
    delivery: { sourceKey: input.package.key, sourceVersion: input.package.release?.version ?? null, checksum },
  };
}

export async function importAppBuilderPackage(input: ImportAppBuilderPackageInput): Promise<AppBuilderApp> {
  const actor = currentUser();
  const tenantId = requireTenantScopeId(actor);
  return db.transaction(async (tx) => {
    const bound = await bindAppBuilderPackage(tx, tenantId, input);
    const [app] = await tx
      .insert(appBuilderApps)
      .values({ tenantId, key: input.key, name: input.name, draft: bound.definition, draftDelivery: bound.delivery })
      .onConflictDoNothing({ target: [appBuilderApps.tenantId, appBuilderApps.key] })
      .returning();
    if (!app) throw new HTTPException(409, { message: '该应用键已存在' });
    await writeAppBuilderAudit(tx, { tenantId, appId: app.id, actorId: actor.userId, event: 'package.imported' });
    return mapAppBuilderApp(app);
  });
}

async function prepareUpgrade(tx: DbTransaction, app: AppBuilderAppRow, input: AppBuilderPackageBindings) {
  const { release } = await loadActiveReleaseContext(tx, app);
  if (stableStringify(app.draft) !== stableStringify(release.definition)) {
    throw new HTTPException(409, { message: '目标已有未发布草稿，请先处理草稿' });
  }
  const [previous] = await tx
    .select({ delivery: appBuilderReleases.delivery })
    .from(appBuilderReleases)
    .where(
      and(
        eq(appBuilderReleases.appId, app.id),
        exactTenantCondition(appBuilderReleases.tenantId, app.tenantId),
        isNotNull(appBuilderReleases.delivery),
      ),
    )
    .orderBy(desc(appBuilderReleases.version))
    .limit(1);
  const bound = await bindAppBuilderPackage(tx, app.tenantId, input);
  if (bound.delivery.sourceKey !== (previous?.delivery?.sourceKey ?? app.key)) {
    throw new HTTPException(409, { message: '应用包来源与该安装实例不匹配' });
  }
  if (
    bound.delivery.sourceVersion === null ||
    bound.delivery.sourceVersion <= (previous?.delivery?.sourceVersion ?? 0)
  ) {
    throw new HTTPException(409, { message: '请选择高于已交付版本的正式发布包' });
  }
  const fingerprint = packageHash({ app: app.id, revision: app.revision, ...bound });
  return { ...bound, fingerprint, targetVersion: release.version };
}

export async function previewAppBuilderPackageUpgrade(
  appId: number,
  input: AppBuilderPackageBindings,
): Promise<AppBuilderPackageUpgradePreview> {
  return db.transaction(async (tx) => {
    const app = await loadVisibleAppRow(tx, appId, { forShare: true });
    const preparation = await prepareUpgrade(tx, app, input);
    const validation = await validateAppBuilderDraftInTransaction(tx, app, { definition: preparation.definition });
    return {
      expectedRevision: app.revision,
      fingerprint: preparation.fingerprint,
      targetVersion: preparation.targetVersion,
      delivery: preparation.delivery,
      validation,
    };
  });
}

export async function stageAppBuilderPackageUpgrade(appId: number, input: StageAppBuilderPackageInput) {
  const actor = currentUser();
  return db.transaction(async (tx) => {
    const app = await loadVisibleAppRow(tx, appId, { forUpdate: true });
    if (app.revision !== input.expectedRevision)
      throw new HTTPException(409, { message: '目标应用已更新，请重新预检' });
    const prepared = await prepareUpgrade(tx, app, input);
    if (prepared.fingerprint !== input.fingerprint)
      throw new HTTPException(409, { message: '应用包或映射已改变，请重新预检' });
    const [updated] = await tx
      .update(appBuilderApps)
      .set({
        draft: prepared.definition,
        draftDelivery: prepared.delivery,
        revision: sql`${appBuilderApps.revision} + 1`,
      })
      .where(and(eq(appBuilderApps.id, app.id), exactTenantCondition(appBuilderApps.tenantId, app.tenantId)))
      .returning();
    if (!updated) throw new HTTPException(409, { message: '目标应用不存在' });
    await writeAppBuilderAudit(tx, {
      tenantId: app.tenantId,
      appId: app.id,
      actorId: actor.userId,
      event: 'package.upgrade.staged',
    });
    return mapAppBuilderApp(updated);
  });
}
