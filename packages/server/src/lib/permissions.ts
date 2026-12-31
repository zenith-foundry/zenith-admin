import { eq, inArray } from 'drizzle-orm';
import { AsyncLocalStorage } from 'node:async_hooks';
import { tryGetContext } from 'hono/context-storage';
import type { DbExecutor } from '../db/types';
import { SUPER_ADMIN_CODE, type DataScope } from '@zenith/shared/identity';
import { db, readSnapshot } from '../db';
import { resolveDbScope, scopeKey } from '../db/scope';
import { users, identityAccessGrants, identityAccessGrantItems, identityPermissionVersions } from '../db/schema';
import { broadcast, sendToUser } from './ws-manager';
import { enabledGroupRolesWith } from './user-group-access';
import { availableNavigation, getPageReadCode, isPermissionAvailable, readPageAccessRows } from './page-access';
import { getTenantPackageFeatureSet } from './tenant-package';
import { config } from '../config';
import redis from './redis';

const CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const CACHE_TTL_SECONDS = 300;
const PERM_CACHE_PREFIX = `${config.redis.keyPrefix}perm:access:v2:`;
const LOCAL_CACHE_LIMIT = 2048;
const localAccess = new Map<number, CacheEntry>();
const pendingAccess = new Map<string, Promise<EffectiveUserAccess>>();

function resolvedAccessScope(): string {
  const scope = resolveDbScope();
  return scope ? scopeKey(scope) : 'unscoped';
}

async function readPermissionGeneration(userId: number): Promise<string> {
  const versions = await db
    .select()
    .from(identityPermissionVersions)
    .where(inArray(identityPermissionVersions.userKey, [0, userId]));
  const byKey = new Map(versions.map(({ userKey, version }) => [userKey, version]));
  return `${byKey.get(0) ?? '0'}:${byKey.get(userId) ?? '0'}`;
}

interface AccessSource {
  kind: 'role' | 'group' | 'direct' | 'approval';
  label: string;
  dataScope: DataScope;
  deptScopeIds: number[];
  permissionCodes: string[];
  explicitPermissionCodes: string[];
  pageReads: Array<{ code: string; title: string }>;
  menuIds: number[];
  grantItem?: { grantId: number; grantItemId: number; expiresAt: string | null };
}

interface EffectiveUserAccess {
  permissions: string[];
  menuIds: number[];
  nextPermissionBoundaryAt: number | null;
  departmentId: number | null;
  userDataScope: DataScope | null;
  userDeptScopeIds: number[];
  superAdmin: boolean;
  sources: AccessSource[];
}

interface CacheEntry extends EffectiveUserAccess {
  timestamp: number;
  generation: string;
}

const emptyAccess: EffectiveUserAccess = {
  permissions: [],
  menuIds: [],
  nextPermissionBoundaryAt: null,
  departmentId: null,
  userDataScope: null,
  userDeptScopeIds: [],
  superAdmin: false,
  sources: [],
};

const freshPermissionStore = new AsyncLocalStorage<{
  userId: number;
  executor: DbExecutor;
  access: EffectiveUserAccess;
}>();

/**
 * 同一请求的授权检查共用一次数据库版本校验。后台任务可以显式选择更短的授权快照作用域。
 */
const requestAccessCache = new WeakMap<object, Map<string, Promise<EffectiveUserAccess>>>();

function requestAccessEntries(): Map<string, Promise<EffectiveUserAccess>> | null {
  const ctx = tryGetContext();
  if (!ctx) return null;
  let entries = requestAccessCache.get(ctx);
  if (!entries) {
    entries = new Map();
    requestAccessCache.set(ctx, entries);
  }
  return entries;
}

function forgetRequestAccess(userId?: number): void {
  const ctx = tryGetContext();
  if (!ctx) return;
  const entries = requestAccessCache.get(ctx);
  if (!entries) return;
  if (userId === undefined) entries.clear();
  else for (const key of entries.keys()) if (key.startsWith(`${userId}:`)) entries.delete(key);
}

/** Background delivery guards must not reuse a permissions snapshot taken before revocation. */
export async function runWithFreshUserPermissions<T>(
  userId: number,
  work: () => Promise<T>,
  executor: DbExecutor = db,
): Promise<T> {
  const access = await fetchUserPermissionData(userId, executor);
  return freshPermissionStore.run({ userId, executor, access }, work);
}

function isCacheEntryValid(entry: CacheEntry | null | undefined): entry is CacheEntry {
  if (!entry || Date.now() - entry.timestamp >= CACHE_TTL) return false;
  return entry.nextPermissionBoundaryAt === null || Date.now() < entry.nextPermissionBoundaryAt;
}

async function readCacheEntry(userId: number, generation: string): Promise<CacheEntry | null> {
  try {
    const raw = await redis.get(`${PERM_CACHE_PREFIX}${userId}`);
    const entry = raw ? (JSON.parse(raw) as CacheEntry) : null;
    return isCacheEntryValid(entry) && entry.generation === generation ? entry : null;
  } catch {
    return null;
  }
}

async function loadPermissionDataUncached(userId: number, scope: string): Promise<EffectiveUserAccess> {
  const generation = `${scope}:${await readPermissionGeneration(userId)}`;
  const local = localAccess.get(userId);
  if (isCacheEntryValid(local) && local.generation === generation) return local;
  const key = `${userId}:${generation}`;
  const pending = pendingAccess.get(key);
  if (pending) return pending;
  const loading = (async () => {
    let entry = await readCacheEntry(userId, generation);
    if (!entry) {
      const data = await readSnapshot((tx) => fetchUserPermissionData(userId, tx));
      entry = { ...data, timestamp: Date.now(), generation };
      await redis.set(`${PERM_CACHE_PREFIX}${userId}`, JSON.stringify(entry), 'EX', CACHE_TTL_SECONDS).catch(() => {});
    }
    if (!localAccess.has(userId) && localAccess.size >= LOCAL_CACHE_LIMIT) {
      const oldest = localAccess.keys().next();
      if (!oldest.done) localAccess.delete(oldest.value);
    }
    localAccess.set(userId, entry);
    return entry;
  })().finally(() => pendingAccess.delete(key));
  pendingAccess.set(key, loading);
  return loading;
}

function loadPermissionData(userId: number): Promise<EffectiveUserAccess> {
  const entries = requestAccessEntries();
  const scope = resolvedAccessScope();
  const key = `${userId}:${scope}`;
  const existing = entries?.get(key);
  if (existing) return existing;
  const pending = loadPermissionDataUncached(userId, scope);
  entries?.set(key, pending);
  if (entries) {
    void pending.catch(() => {
      if (entries.get(key) === pending) entries.delete(key);
    });
  }
  return pending;
}

/**
 * 平台超管判定：角色 code 含 super_admin **且** 归属平台（tenantId 为 null）。
 * 仅凭 code 判定会被租户自建同名角色伪造（横向/纵向提权），必须双条件校验。
 */
export function isSuperAdmin(user: { roles: string[]; tenantId?: number | null }): boolean {
  return user.roles.includes(SUPER_ADMIN_CODE) && (user.tenantId ?? null) === null;
}

export async function getUserPermissions(userId: number): Promise<string[]> {
  return (await getUserEffectiveAccess(userId)).permissions;
}

export async function getUserMenuIds(userId: number): Promise<number[]> {
  return (await getUserEffectiveAccess(userId)).menuIds;
}

export async function getUserPermissionBoundary(userId: number): Promise<number | null> {
  return (await getUserEffectiveAccess(userId)).nextPermissionBoundaryAt;
}

export async function getUserEffectiveAccess(userId: number, executor?: DbExecutor): Promise<EffectiveUserAccess> {
  const fresh = freshPermissionStore.getStore();
  if (fresh?.userId === userId && (!executor || fresh.executor === executor)) return fresh.access;
  return executor && executor !== db ? fetchUserPermissionData(userId, executor) : loadPermissionData(userId);
}

const roleAccess = {
  columns: { name: true, code: true, tenantId: true, permissionCodes: true, dataScope: true, status: true },
  with: { roleMenus: { columns: { menuId: true } }, deptScopes: { columns: { deptId: true } } },
} as const;

async function fetchUserPermissionData(userId: number, executor: DbExecutor = db): Promise<EffectiveUserAccess> {
  const now = new Date();
  const user = await executor.query.users.findFirst({
    where: eq(users.id, userId),
    columns: { tenantId: true, status: true, departmentId: true, userDataScope: true },
    with: {
      userRoles: { columns: {}, with: { role: roleAccess } },
      directPermissions: { columns: { permissionCode: true, dataScope: true, deptScopeIds: true } },
      userMenus: { columns: { menuId: true } },
      userDeptScopes: { columns: { deptId: true } },
      userGroupMembers: enabledGroupRolesWith(roleAccess),
      accessGrants: {
        where: inArray(identityAccessGrants.status, ['scheduled', 'active']),
        with: {
          items: { where: inArray(identityAccessGrantItems.status, ['scheduled', 'active']) },
        },
      },
    },
  });
  if (!user || user.status !== 'enabled') return emptyAccess;
  const enabledRoles = user.userRoles
    .map((binding) => binding.role)
    .filter((role) => role.status === 'enabled' && role.tenantId === user.tenantId);
  const groupRoles = user.userGroupMembers
    .filter(({ group }) => group.status === 'enabled')
    .flatMap(({ group }) =>
      group.groupRoles
        .filter(({ role }) => role.status === 'enabled' && role.tenantId === user.tenantId)
        .map(({ role }) => ({ role, group })),
    );
  const grants = user.accessGrants.filter((grant) => grant.tenantId === user.tenantId);
  const hasPages =
    user.userMenus.length > 0 ||
    enabledRoles.some((role) => role.roleMenus.length > 0) ||
    groupRoles.some(({ role }) => role.roleMenus.length > 0) ||
    grants.some((grant) => grant.items.some((item) => item.menuId != null));
  const superAdmin = user.tenantId === null && enabledRoles.some((role) => role.code === SUPER_ADMIN_CODE);
  const [features, navigation] = await Promise.all([
    getTenantPackageFeatureSet(user.tenantId, executor),
    hasPages ? readPageAccessRows(executor) : [],
  ]);
  const pages = new Map(
    availableNavigation(navigation, features, user.tenantId === null)
      .filter((page) => page.type === 'menu')
      .map((page) => [page.id, page]),
  );
  const platform = user.tenantId === null;
  const canUse = (code: string) => isPermissionAvailable(code, features, platform);
  const sources: AccessSource[] = [];
  const collect = (
    kind: AccessSource['kind'],
    label: string,
    dataScope: DataScope,
    deptScopeIds: number[],
    codes: readonly string[],
    pageIds: readonly number[],
    grantItem?: AccessSource['grantItem'],
  ) => {
    const explicitPermissionCodes = codes.filter(canUse);
    const permissionCodes = new Set(explicitPermissionCodes);
    const menuIds: number[] = [];
    const pageReads: AccessSource['pageReads'] = [];
    for (const id of pageIds) {
      const page = pages.get(id);
      if (!page) continue;
      const read = getPageReadCode(page);
      if (read && !canUse(read)) continue;
      if (read) {
        permissionCodes.add(read);
        pageReads.push({ code: read, title: page.title });
      }
      menuIds.push(id);
    }
    if (kind === 'role' || kind === 'group' || menuIds.length || permissionCodes.size) {
      sources.push({
        kind,
        label,
        dataScope,
        deptScopeIds,
        explicitPermissionCodes,
        pageReads,
        permissionCodes: [...permissionCodes],
        menuIds,
        grantItem,
      });
    }
  };
  for (const role of enabledRoles) {
    collect(
      'role',
      `角色：${role.name}`,
      role.dataScope,
      role.deptScopes.map((row) => row.deptId),
      role.permissionCodes,
      role.roleMenus.map((row) => row.menuId),
    );
  }
  for (const { role, group } of groupRoles) {
    collect(
      'group',
      `角色：${role.name}（用户组：${group.name}）`,
      role.dataScope,
      role.deptScopes.map((row) => row.deptId),
      role.permissionCodes,
      role.roleMenus.map((row) => row.menuId),
    );
  }
  collect(
    'direct',
    '用户直接授权',
    'self',
    [],
    [],
    user.userMenus.map((row) => row.menuId),
  );
  for (const direct of user.directPermissions) {
    collect('direct', '用户直接授权', direct.dataScope, direct.deptScopeIds, [direct.permissionCode], []);
  }
  const isActive = (window: { startsAt: Date; expiresAt: Date | null }) =>
    window.startsAt <= now && (!window.expiresAt || window.expiresAt > now);
  for (const grant of grants.filter(isActive)) {
    for (const item of grant.items.filter(isActive)) {
      const page = item.menuId == null ? null : pages.get(item.menuId);
      if (item.menuId != null && (!page || getPageReadCode(page) !== item.permissionCode)) continue;
      collect(
        'approval',
        `审批授权 #${grant.id}`,
        item.dataScope,
        item.deptScopeIds,
        page ? [] : [item.permissionCode],
        page ? [page.id] : [],
        {
          grantId: grant.id,
          grantItemId: item.id,
          expiresAt: item.expiresAt?.toISOString() ?? null,
        },
      );
    }
  }
  const nextPermissionBoundaryAt = grants
    .flatMap((grant) => [grant, ...grant.items])
    .flatMap((item) => [item.startsAt, item.expiresAt])
    .filter((date): date is Date => date !== null && date > now)
    .reduce<number | null>(
      (boundary, date) => (boundary === null ? date.getTime() : Math.min(boundary, date.getTime())),
      null,
    );
  return {
    permissions: [...new Set(sources.flatMap((source) => source.permissionCodes))].sort(),
    menuIds: [...new Set(sources.flatMap((source) => source.menuIds))],
    nextPermissionBoundaryAt,
    sources,
    departmentId: user.departmentId,
    userDataScope: user.userDataScope,
    userDeptScopeIds: user.userDeptScopes.map((row) => row.deptId),
    superAdmin,
  };
}

/** PostgreSQL 在授权变更事务中记录新版本，WebSocket 只负责刷新已打开的界面。 */
export async function notifyUserPermissionsChanged(userId: number): Promise<void> {
  await clearUserPermissionCache(userId);
  sendToUser(userId, { type: 'identity:permissions-changed', payload: { userId } });
}

export async function notifyNavigationPermissionsChanged(): Promise<void> {
  await clearUserPermissionCache();
  broadcast({ type: 'identity:permissions-changed', payload: { userId: null } });
}

export async function clearUserPermissionCache(userId?: number): Promise<void> {
  forgetRequestAccess(userId);
  if (userId === undefined) {
    localAccess.clear();
    return;
  }
  localAccess.delete(userId);
  await redis.del(`${PERM_CACHE_PREFIX}${userId}`).catch(() => {});
}
