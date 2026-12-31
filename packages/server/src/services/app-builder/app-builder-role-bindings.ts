import type { AppBuilderDefinition } from '@zenith/shared/app-builder';
import { and, eq, inArray } from 'drizzle-orm';
import { roles } from '../../db/schema';
import type { DbTransaction } from '../../db/types';
import { exactTenantCondition } from '../../lib/tenant';

export async function appBuilderRoleBindingIssues(
  tx: DbTransaction,
  definition: AppBuilderDefinition,
  tenantId: number | null,
) {
  const requested = [...new Set(definition.models.flatMap(({ policies }) => policies.map(({ role }) => role)))].sort();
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
      message: `目标环境的角色「${role}」不存在或已停用`,
    }));
}
