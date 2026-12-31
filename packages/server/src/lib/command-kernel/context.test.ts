import type { Context } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { buildCommandContext, dbScopeForStoredCommand, resolveCommandContext } from './context';

const config = vi.hoisted(() => ({ multiTenantMode: false }));
vi.mock('../../config', () => ({ config }));

function platformUserInTenant() {
  return resolveCommandContext({
    get: (key: string) =>
      key === 'user' ? { userId: 7, tenantId: null, viewingTenantId: 12, roles: ['super_admin'] } : undefined,
  } as Context);
}

describe('命令的持久化作用域', () => {
  it('单租户部署以 system 执行，旧视角仍参与幂等键隔离', () => {
    config.multiTenantMode = false;
    const command = platformUserInTenant();
    expect(command).toMatchObject({ scopeMode: 'system', tenantId: null, scopeKey: 'user:12:7' });
    expect(dbScopeForStoredCommand(command.scopeMode, command.tenantId).mode).toBe('system');
    expect(buildCommandContext({ kind: 'member', actorId: 7, tenantId: 12 })).toMatchObject({
      scopeMode: 'system',
      tenantId: null,
      scopeKey: 'member:12:7',
    });
  });

  it('多租户部署保留当前租户作为执行范围', () => {
    config.multiTenantMode = true;
    const command = platformUserInTenant();
    expect(command).toMatchObject({ scopeMode: 'tenant', tenantId: 12, scopeKey: 'user:12:7' });
    expect(dbScopeForStoredCommand(command.scopeMode, command.tenantId)).toEqual({ mode: 'tenant', tenantId: 12 });
  });
});
