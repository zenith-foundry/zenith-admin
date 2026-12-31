import { collectAppBuilderRoles, type AppBuilderDefinition } from '@zenith/shared/app-builder';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { roles } from '../../db/schema';
import type { DbTransaction } from '../../db/types';
import { currentUser } from '../../lib/context';
import { exactTenantCondition, requireTenantScopeId } from '../../lib/tenant';

export async function listAppBuilderRoleOptions() {
  const tenantId = requireTenantScopeId(currentUser());
  return db
    .select({ code: roles.code, name: roles.name })
    .from(roles)
    .where(and(exactTenantCondition(roles.tenantId, tenantId), eq(roles.status, 'enabled')))
    .orderBy(asc(roles.id));
}

export async function appBuilderRoleBindingIssues(
  tx: DbTransaction,
  definition: AppBuilderDefinition,
  tenantId: number | null,
) {
  const requested = collectAppBuilderRoles(definition);
  if (!requested.length) return [];
  const available = new Set(
    (
      await tx
        .select({ code: roles.code })
        .from(roles)
        .where(
          and(
            exactTenantCondition(roles.tenantId, tenantId),
            eq(roles.status, 'enabled'),
            inArray(roles.code, requested),
          ),
        )
        .for('share')
    ).map(({ code }) => code),
  );
  return requested
    .filter((role) => !available.has(role))
    .map((role) => ({
      path: `roles.${role}`,
      code: 'package_role_unavailable',
      message: `目标租户角色目录中不存在或已停用的角色「${role}」，请在角色映射中显式选择目标应用角色（不能使用平台角色代替）`,
    }));
}
