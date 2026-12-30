import {
  APP_BUILDER_PACKAGE_FORMAT,
  APP_BUILDER_PACKAGE_VERSION,
  compileAppBuilderDefinition,
  type AppBuilderApp,
  type AppBuilderPackage,
  type ImportAppBuilderPackageInput,
} from '@zenith/shared/app-builder';
import { and, eq } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { appBuilderApps, appBuilderReleases } from '../../db/schema';
import { currentUser } from '../../lib/context';
import { formatTimestamps } from '../../lib/datetime';
import { exactTenantCondition, getEffectiveTenantId, requireTenantScopeId } from '../../lib/tenant';
import { writeAppBuilderAudit } from './app-builder-audit';

export async function exportAppBuilderPackage(appId: number): Promise<AppBuilderPackage> {
  const tenantId = getEffectiveTenantId(currentUser());
  const [app] = await db
    .select({ key: appBuilderApps.key, name: appBuilderApps.name, definition: appBuilderReleases.definition })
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
  return { ...app, format: APP_BUILDER_PACKAGE_FORMAT, version: APP_BUILDER_PACKAGE_VERSION };
}

export async function importAppBuilderPackage(input: ImportAppBuilderPackageInput): Promise<AppBuilderApp> {
  const actor = currentUser();
  const tenantId = requireTenantScopeId(actor);
  const definition = input.package.definition;
  const roleBindings = new Map(Object.entries(input.roleBindings ?? {}));
  const declaredRoles = new Set(definition.models.flatMap((model) => model.policies.map((policy) => policy.role)));
  if ([...roleBindings.keys()].some((role) => !declaredRoles.has(role))) {
    throw new HTTPException(422, { message: '角色映射包含应用包未声明的角色' });
  }
  const compiled = compileAppBuilderDefinition({
    ...definition,
    models: definition.models.map((model) => ({
      ...model,
      policies: model.policies.map((policy) => ({ ...policy, role: roleBindings.get(policy.role) ?? policy.role })),
    })),
  });
  if (!compiled.ok) {
    const issue = compiled.issues[0];
    throw new HTTPException(422, { message: `应用包定义无效：${issue?.path ?? ''} ${issue?.message ?? ''}` });
  }

  return db.transaction(async (tx) => {
    const [app] = await tx
      .insert(appBuilderApps)
      .values({ tenantId, key: input.key, name: input.name, draft: compiled.definition })
      .onConflictDoNothing({ target: [appBuilderApps.tenantId, appBuilderApps.key] })
      .returning();
    if (!app) throw new HTTPException(409, { message: '该应用键已存在' });
    await writeAppBuilderAudit(tx, { tenantId, appId: app.id, actorId: actor.userId, event: 'package.imported' });
    return {
      id: app.id,
      key: app.key,
      name: app.name,
      draft: app.draft,
      revision: app.revision,
      activeVersion: app.activeVersion,
      ...formatTimestamps(app),
    };
  });
}
