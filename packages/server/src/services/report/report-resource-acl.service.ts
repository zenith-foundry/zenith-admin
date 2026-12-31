import { requireRow } from '../../lib/db-assert';
import { HTTPException } from 'hono/http-exception';
import { and, eq, exists, inArray, isNull, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import {
  reportResourceAclSchema,
  type GrantReportResourceAclInput,
  type ReportAclRole,
  type ReportAclSubjectType,
  type ReportResourceAcl,
  type ReportResourceType,
  type UpdateReportResourceAclInput,
} from '@zenith/shared/report';
import { db } from '../../db';
import {
  departments,
  reportAssetTemplates,
  reportDashboards,
  reportDatasets,
  reportDatasources,
  reportFillTemplates,
  reportFolders,
  reportMetrics,
  reportPrintTemplates,
  reportResourceAcls,
  roles,
  userGroups,
  userRoles,
  users,
} from '../../db/schema';
import { getUserEnabledGroupIds } from '../../lib/user-group-access';
import { currentUser, currentUserOrNull, isSuperAdmin } from '../../lib/context';
import { rethrowPgUniqueViolation } from '../../lib/db-errors';
import { parseDateTimeInput } from '../../lib/datetime';
import { config as appConfig } from '../../config';
import { isPlatformAdmin } from '../../lib/tenant';
import { reportScopedWhere, reportTenantScope } from './report-access';
import { resolveReportResource } from './report-resource.service';
import { pickEntity } from '../../lib/entity-map';

const ACL_RANK: Record<ReportAclRole, number> = { viewer: 1, editor: 2, owner: 3 };

export interface AccessCandidate {
  id: number;
  tenantId: number | null;
  ownerId: number | null;
  folderId: number | null;
  createdBy: number | null;
}

export interface SubjectSet {
  user: Set<number>;
  role: Set<number>;
  department: Set<number>;
  user_group: Set<number>;
}

export interface AclEvaluationEntry {
  tenantId: number | null;
  resourceType: ReportResourceType;
  resourceId: number;
  subjectType: ReportAclSubjectType;
  subjectId: number;
  role: ReportAclRole;
  inheritFromFolder: boolean;
  expiresAt: Date | null;
}

export function reportAclRoleSatisfies(actual: ReportAclRole, required: ReportAclRole): boolean {
  return ACL_RANK[actual] >= ACL_RANK[required];
}

export function isReportAclActive(expiresAt: Date | null, now = new Date()): boolean {
  return expiresAt === null || expiresAt.getTime() > now.getTime();
}

type CurrentRequestUser = NonNullable<ReturnType<typeof currentUserOrNull>>;
type ReportResourceRecord = Awaited<ReturnType<typeof resolveReportResource>>;

interface RequestAclMemo {
  subjects?: Promise<SubjectSet>;
  roles?: Map<string, Promise<ReportAclRole | null>>;
  accessChecks?: Map<string, Promise<ReportResourceRecord>>;
}

export interface ReportResourceAccessColumns {
  id: AnyPgColumn;
  tenantId: AnyPgColumn;
  ownerId: AnyPgColumn;
  folderId: AnyPgColumn;
  createdBy: AnyPgColumn;
}

export interface ReportResourceTableRef {
  table: PgTable;
  columns: ReportResourceAccessColumns;
}

function reportResourceTableRef(resourceType: ReportResourceType): ReportResourceTableRef {
  switch (resourceType) {
    case 'datasource':
      return { table: reportDatasources, columns: reportDatasources };
    case 'dataset':
      return { table: reportDatasets, columns: reportDatasets };
    case 'dashboard':
      return { table: reportDashboards, columns: reportDashboards };
    case 'metric':
      return { table: reportMetrics, columns: reportMetrics };
    case 'print_template':
      return { table: reportPrintTemplates, columns: reportPrintTemplates };
    case 'fill_template':
      return { table: reportFillTemplates, columns: reportFillTemplates };
    case 'asset_template':
      return { table: reportAssetTemplates, columns: reportAssetTemplates };
  }
}

// 仅在单次请求的用户对象生命周期内复用 ACL 查询结果：列表/仪表盘一次请求会多次校验同一资源，
// 不跨请求共享，避免 ACL 变更后的陈旧权限。
const requestAclMemos = new WeakMap<object, RequestAclMemo>();

function currentAclMemo(): { user: CurrentRequestUser; memo: RequestAclMemo } | null {
  const user = currentUserOrNull();
  if (!user) return null;
  let memo = requestAclMemos.get(user);
  if (!memo) {
    memo = {};
    requestAclMemos.set(user, memo);
  }
  return { user, memo };
}

function emptySubjects(): SubjectSet {
  return { user: new Set(), role: new Set(), department: new Set(), user_group: new Set() };
}

async function loadSubjectsForUser(userId: number): Promise<SubjectSet> {
  const [userRow, directRoles, groupIds] = await Promise.all([
    db
      .select({ departmentId: users.departmentId })
      .from(users)
      .where(reportScopedWhere(users, eq(users.id, userId)))
      .limit(1),
    db.select({ roleId: userRoles.roleId }).from(userRoles).where(eq(userRoles.userId, userId)),
    // 仅启用组参与授权匹配：禁用组的成员立即失去按组授予的资源（口径见 user-group-access）
    getUserEnabledGroupIds(userId),
  ]);
  return {
    user: new Set([userId]),
    role: new Set(directRoles.map((row) => row.roleId)),
    department: new Set(userRow[0]?.departmentId ? [userRow[0].departmentId] : []),
    user_group: new Set(groupIds),
  };
}

async function loadCurrentSubjects(): Promise<SubjectSet> {
  const current = currentAclMemo();
  if (!current) return emptySubjects();
  current.memo.subjects ??= loadSubjectsForUser(current.user.userId);
  return current.memo.subjects;
}

/** 目标用户是否为超级管理员（按启用中的 super_admin 角色判定） */
async function isTargetSuperAdmin(userId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: roles.id })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(userRoles.userId, userId), eq(roles.code, 'super_admin'), eq(roles.status, 'enabled')))
    .limit(1);
  return !!row;
}

function subjectMatches(acl: { subjectType: ReportAclSubjectType; subjectId: number }, subjects: SubjectSet): boolean {
  return subjects[acl.subjectType].has(acl.subjectId);
}

async function loadFolderAncestors(folderId: number | null): Promise<number[]> {
  if (!folderId) return [];
  const [folder] = await db
    .select({ ancestorIds: reportFolders.ancestorIds })
    .from(reportFolders)
    .where(reportScopedWhere(reportFolders, eq(reportFolders.id, folderId)))
    .limit(1);
  return folder ? [...folder.ancestorIds, folderId] : [folderId];
}

function legacyResourceAllows(resource: AccessCandidate): boolean {
  return resource.ownerId === null && resource.createdBy === null;
}

export function resolveReportAclRoleFromEntries(
  resourceType: ReportResourceType,
  resource: AccessCandidate,
  userId: number | null,
  superAdmin: boolean,
  subjects: SubjectSet,
  folderIds: number[],
  rows: AclEvaluationEntry[],
  now = new Date(),
): ReportAclRole | null {
  if (!userId) return null;
  if (superAdmin) return 'owner';
  if (resource.ownerId === userId || (!resource.ownerId && resource.createdBy === userId)) return 'owner';
  if (legacyResourceAllows(resource)) return 'owner';
  let role: ReportAclRole | null = null;
  for (const acl of rows) {
    if (acl.tenantId !== resource.tenantId || acl.resourceType !== resourceType) continue;
    const direct = acl.resourceId === resource.id && !acl.inheritFromFolder;
    const inherited = folderIds.includes(acl.resourceId) && acl.inheritFromFolder;
    if ((!direct && !inherited) || !isReportAclActive(acl.expiresAt, now) || !subjectMatches(acl, subjects)) continue;
    if (!role || ACL_RANK[acl.role] > ACL_RANK[role]) role = acl.role;
  }
  return role;
}

async function resolveEffectiveRoleForUser(
  resourceType: ReportResourceType,
  resource: AccessCandidate,
  userId: number,
  superAdmin: boolean,
  memo?: RequestAclMemo,
): Promise<ReportAclRole | null> {
  if (
    superAdmin ||
    resource.ownerId === userId ||
    (!resource.ownerId && resource.createdBy === userId) ||
    legacyResourceAllows(resource)
  ) {
    return 'owner';
  }
  const [subjects, folderIds] = await Promise.all([
    memo ? loadCurrentSubjects() : loadSubjectsForUser(userId),
    loadFolderAncestors(resource.folderId),
  ]);
  const resourceIds = [resource.id, ...folderIds];
  const rows = await db
    .select()
    .from(reportResourceAcls)
    .where(
      reportScopedWhere(
        reportResourceAcls,
        and(eq(reportResourceAcls.resourceType, resourceType), inArray(reportResourceAcls.resourceId, resourceIds))!,
      ),
    );
  return resolveReportAclRoleFromEntries(resourceType, resource, userId, false, subjects, folderIds, rows);
}

async function resolveEffectiveRole(
  resourceType: ReportResourceType,
  resource: AccessCandidate,
): Promise<ReportAclRole | null> {
  const current = currentAclMemo();
  if (!current) return null;
  const key = `${resourceType}:${resource.id}`;
  current.memo.roles ??= new Map();
  const cached = current.memo.roles.get(key);
  if (cached) return cached;
  const pending = resolveEffectiveRoleForUser(
    resourceType,
    resource,
    current.user.userId,
    isSuperAdmin(),
    current.memo,
  ).catch((error) => {
    current.memo.roles?.delete(key);
    throw error;
  });
  current.memo.roles.set(key, pending);
  return pending;
}

export async function ensureReportResourceAccess(
  resourceType: ReportResourceType,
  id: number,
  requiredRole: ReportAclRole,
  options?: { allowAnonymous?: boolean },
) {
  const current = currentAclMemo();
  if (!current) {
    const resource = await resolveReportResource(resourceType, id);
    if (options?.allowAnonymous) return resource;
    await assertLoadedReportResourceAccess(resourceType, resource, requiredRole);
    return resource;
  }
  const key = `${resourceType}:${id}:${requiredRole}`;
  current.memo.accessChecks ??= new Map();
  const cached = current.memo.accessChecks.get(key);
  if (cached) return cached;
  const pending = (async () => {
    const resource = await resolveReportResource(resourceType, id);
    await assertLoadedReportResourceAccess(resourceType, resource, requiredRole);
    return resource;
  })().catch((error) => {
    current.memo.accessChecks?.delete(key);
    throw error;
  });
  current.memo.accessChecks.set(key, pending);
  return pending;
}

/** Reuse the ACL fields of a resource already read under reportScopedWhere. */
export async function assertLoadedReportResourceAccess(
  resourceType: ReportResourceType,
  resource: AccessCandidate,
  requiredRole: ReportAclRole,
): Promise<void> {
  const role = await resolveEffectiveRole(resourceType, resource);
  if (!role || !reportAclRoleSatisfies(role, requiredRole)) {
    throw new HTTPException(403, { message: '无权访问该报表资源' });
  }
}

interface ReportAclContext {
  userId: number;
  superAdmin: boolean;
  subjects: SubjectSet;
}

async function loadReportAclContext(): Promise<ReportAclContext | null> {
  const current = currentAclMemo();
  if (!current) return null;
  if (isSuperAdmin()) {
    return { userId: current.user.userId, superAdmin: true, subjects: emptySubjects() };
  }
  return {
    userId: current.user.userId,
    superAdmin: false,
    subjects: await loadCurrentSubjects(),
  };
}

function rawColumn(tableName: string, columnName: string): SQL {
  return sql.raw(`"${tableName}"."${columnName}"`);
}

// 关联子查询内的列用原始标识符输出：Drizzle 关系查询会把 SQL 中的 Column chunk
// 统一改写成根表别名，导致 ACL / 目录表列被错映射到主表。
const ACL_COL = {
  tenantId: rawColumn('report_resource_acls', 'tenant_id'),
  resourceType: rawColumn('report_resource_acls', 'resource_type'),
  resourceId: rawColumn('report_resource_acls', 'resource_id'),
  subjectType: rawColumn('report_resource_acls', 'subject_type'),
  subjectId: rawColumn('report_resource_acls', 'subject_id'),
  role: rawColumn('report_resource_acls', 'role'),
  inheritFromFolder: rawColumn('report_resource_acls', 'inherit_from_folder'),
  expiresAt: rawColumn('report_resource_acls', 'expires_at'),
} as const;

const FOLDER_COL = {
  id: rawColumn('report_folders', 'id'),
  tenantId: rawColumn('report_folders', 'tenant_id'),
  ancestorIds: rawColumn('report_folders', 'ancestor_ids'),
} as const;

function buildSubjectCondition(context: ReportAclContext): SQL {
  const conditions: SQL[] = [];
  const add = (subjectType: ReportAclSubjectType, ids: Set<number>) => {
    if (ids.size === 0) return;
    const list = sql.join(
      [...ids].map((id) => sql`${id}`),
      sql`, `,
    );
    conditions.push(sql`(${ACL_COL.subjectType} = ${subjectType} and ${ACL_COL.subjectId} in (${list}))`);
  };
  add('user', context.subjects.user);
  add('role', context.subjects.role);
  add('department', context.subjects.department);
  add('user_group', context.subjects.user_group);
  if (conditions.length === 0) return sql`false`;
  if (conditions.length === 1) return conditions[0]!;
  return sql`(${sql.join(conditions, sql` or `)})`;
}

/**
 * SQL 版本的单资源访问谓词，与 `resolveReportAclRoleFromEntries` 保持同一口径：
 * 超管由调用方短路；资源 owner / createdBy 回退 / 无归属历史资源直接有 owner 权限；
 * 其余走 report_resource_acls 的直接授权或沿 report_folders.ancestor_ids 继承的授权，
 * 并要求租户一致、未过期、主体命中且角色等级满足 requiredRole。
 */
function buildReportAccessSql(
  columns: ReportResourceAccessColumns,
  resourceType: ReportResourceType,
  requiredRole: ReportAclRole,
  context: ReportAclContext,
): SQL {
  const folderChainMatch = sql`exists (
    select 1 from ${reportFolders}
    where ${FOLDER_COL.id} = ${columns.folderId}
      and ${FOLDER_COL.tenantId} is not distinct from ${columns.tenantId}
      and (
        ${ACL_COL.resourceId} = ${FOLDER_COL.id}
        or ${ACL_COL.resourceId} = any(${FOLDER_COL.ancestorIds})
      )
  )`;
  const aclMatch = sql`exists (
    select 1 from ${reportResourceAcls}
    where ${ACL_COL.tenantId} is not distinct from ${columns.tenantId}
      and ${ACL_COL.resourceType} = ${resourceType}
      and (${ACL_COL.expiresAt} is null or ${ACL_COL.expiresAt} > now())
      and (${buildSubjectCondition(context)})
      and (case ${ACL_COL.role} when 'owner' then 3 when 'editor' then 2 else 1 end >= ${ACL_RANK[requiredRole]})
      and (
        (${ACL_COL.inheritFromFolder} = false and ${ACL_COL.resourceId} = ${columns.id})
        or (${ACL_COL.inheritFromFolder} = true and ${folderChainMatch})
      )
  )`;
  const tenantScope = reportTenantScope({ tenantId: columns.tenantId });
  const ownershipMatch = or(
    eq(columns.ownerId, context.userId),
    and(isNull(columns.ownerId), eq(columns.createdBy, context.userId))!,
    and(isNull(columns.ownerId), isNull(columns.createdBy))!,
    aclMatch,
  )!;
  return and(tenantScope, ownershipMatch)!;
}

export async function reportResourceAccessCondition(
  resourceType: ReportResourceType,
  requiredRole: ReportAclRole = 'viewer',
): Promise<SQL | undefined> {
  const context = await loadReportAclContext();
  if (!context) return sql`false`;
  if (context.superAdmin) return undefined;
  const { columns } = reportResourceTableRef(resourceType);
  return buildReportAccessSql(columns, resourceType, requiredRole, context);
}

/**
 * 同一资源表查询（尤其是 drizzle relational `db.query.*.findMany` 会别名根表）用的顶层谓词：
 * 外层只出现 `column IN (SELECT id ...)`，权限条件在独立子查询内以真实表名求值。
 */
export async function reportResourceAccessInCondition(
  resourceType: ReportResourceType,
  column: AnyPgColumn,
  requiredRole: ReportAclRole = 'viewer',
): Promise<SQL | undefined> {
  const context = await loadReportAclContext();
  if (!context) return sql`false`;
  if (context.superAdmin) return undefined;
  const { table, columns } = reportResourceTableRef(resourceType);
  const accessSql = buildReportAccessSql(columns, resourceType, requiredRole, context);
  return inArray(column, db.select({ id: columns.id }).from(table).where(accessSql));
}

const REPORT_RESOURCE_ACCESS_TYPES: ReportResourceType[] = [
  'datasource',
  'dataset',
  'dashboard',
  'metric',
  'print_template',
  'fill_template',
  'asset_template',
];

/** 关联表只保存 (resourceType, resourceId) 时的访问谓词。 */
export async function reportResourcePairAccessCondition(
  resourceTypeColumn: AnyPgColumn,
  resourceIdColumn: AnyPgColumn,
  requiredRole: ReportAclRole = 'viewer',
): Promise<SQL> {
  const context = await loadReportAclContext();
  if (!context) return sql`false`;
  if (context.superAdmin) {
    return or(...REPORT_RESOURCE_ACCESS_TYPES.map((type) => eq(resourceTypeColumn, type))) ?? sql`false`;
  }
  const conditions = REPORT_RESOURCE_ACCESS_TYPES.map((type) => {
    const { table, columns } = reportResourceTableRef(type);
    const accessSql = buildReportAccessSql(columns, type, requiredRole, context);
    return sql`(${resourceTypeColumn} = ${type} and exists (
      select 1 from ${table}
      where ${columns.id} = ${resourceIdColumn} and ${accessSql}
    ))`;
  });
  return or(...conditions) ?? sql`false`;
}

export async function filterReportResourceRowsByAccess<T extends { id: number }>(
  resourceType: ReportResourceType,
  rows: T[],
  requiredRole: ReportAclRole = 'viewer',
): Promise<T[]> {
  if (rows.length === 0) return rows;
  const context = await loadReportAclContext();
  if (!context) return [];
  if (context.superAdmin) return rows;
  const { table, columns } = reportResourceTableRef(resourceType);
  const allowedRows = await db
    .select({ id: columns.id })
    .from(table)
    .where(
      and(
        inArray(
          columns.id,
          rows.map((row) => row.id),
        ),
        buildReportAccessSql(columns, resourceType, requiredRole, context),
      )!,
    );
  const allowed = new Set(allowedRows.map((row) => Number(row.id)));
  return rows.filter((row) => allowed.has(row.id));
}

/**
 * 列表查询的资源可见范围条件（叠进 `buildWhere`）：
 * - 指定了某个资源（`pinnedId`，如按 datasetId 过滤）→ 校验其访问权后返回 `eq(column, id)`；
 * - 否则返回关联 `EXISTS` 谓词：超管不限（`undefined`），无登录用户返回 `sql\`false\``。
 *
 * @example
 * const visible = await accessibleReportResourceCondition('dataset', reportDqRules.datasetId, { pinnedId: query.datasetId });
 * const where = buildWhere(scope, visible, …);
 */
export async function accessibleReportResourceCondition(
  resourceType: ReportResourceType,
  column: SQLWrapper,
  options: { readonly pinnedId?: number; readonly requiredRole?: ReportAclRole } = {},
): Promise<SQL | undefined | null> {
  const role = options.requiredRole ?? 'viewer';
  if (options.pinnedId) {
    await ensureReportResourceAccess(resourceType, options.pinnedId, role);
    return eq(column, options.pinnedId);
  }
  const context = await loadReportAclContext();
  if (!context) return sql`false`;
  if (context.superAdmin) return undefined;
  const { table, columns } = reportResourceTableRef(resourceType);
  const accessSql = buildReportAccessSql(columns, resourceType, role, context);
  return sql`exists (select 1 from ${table} where ${columns.id} = ${column} and ${accessSql})`;
}

async function ensureAclSubject(
  subjectType: ReportAclSubjectType,
  subjectId: number,
  tenantId: number | null,
): Promise<void> {
  let row: { id: number; tenantId: number | null } | undefined;
  switch (subjectType) {
    case 'user':
      [row] = await db
        .select({ id: users.id, tenantId: users.tenantId })
        .from(users)
        .where(eq(users.id, subjectId))
        .limit(1);
      break;
    case 'role':
      [row] = await db
        .select({ id: roles.id, tenantId: roles.tenantId })
        .from(roles)
        .where(eq(roles.id, subjectId))
        .limit(1);
      break;
    case 'department':
      [row] = await db
        .select({ id: departments.id, tenantId: departments.tenantId })
        .from(departments)
        .where(eq(departments.id, subjectId))
        .limit(1);
      break;
    case 'user_group':
      [row] = await db
        .select({ id: userGroups.id, tenantId: userGroups.tenantId })
        .from(userGroups)
        .where(eq(userGroups.id, subjectId))
        .limit(1);
      break;
  }
  if (!row || row.tenantId !== tenantId) throw new HTTPException(400, { message: '授权主体不存在或跨租户' });
}

async function ensureFolderAclManager(folderId: number, resourceType: ReportResourceType) {
  const [folderOrUndefined] = await db
    .select()
    .from(reportFolders)
    .where(
      reportScopedWhere(
        reportFolders,
        and(eq(reportFolders.id, folderId), eq(reportFolders.resourceType, resourceType))!,
      ),
    )
    .limit(1);
  const folder = requireRow(folderOrUndefined, '资源目录不存在');
  const user = currentUserOrNull();
  if (!user || (!isSuperAdmin() && folder.ownerId !== user.userId && folder.createdBy !== user.userId)) {
    throw new HTTPException(403, { message: '仅目录负责人可管理继承权限' });
  }
  return folder;
}

export function mapReportResourceAcl(row: typeof reportResourceAcls.$inferSelect): ReportResourceAcl {
  return pickEntity(reportResourceAclSchema, row);
}

export async function listReportResourceAcls(
  resourceType: ReportResourceType,
  resourceId: number,
  inheritFromFolder = false,
): Promise<ReportResourceAcl[]> {
  if (inheritFromFolder) await ensureFolderAclManager(resourceId, resourceType);
  else await ensureReportResourceAccess(resourceType, resourceId, 'owner');
  const rows = await db
    .select()
    .from(reportResourceAcls)
    .where(
      reportScopedWhere(
        reportResourceAcls,
        and(
          eq(reportResourceAcls.resourceType, resourceType),
          eq(reportResourceAcls.resourceId, resourceId),
          eq(reportResourceAcls.inheritFromFolder, inheritFromFolder),
        )!,
      ),
    );
  return rows.map(mapReportResourceAcl);
}

export async function grantReportResourceAcl(input: GrantReportResourceAclInput): Promise<ReportResourceAcl> {
  const target = input.inheritFromFolder
    ? await ensureFolderAclManager(input.resourceId, input.resourceType)
    : await ensureReportResourceAccess(input.resourceType, input.resourceId, 'owner');
  await ensureAclSubject(input.subjectType, input.subjectId, target.tenantId ?? null);
  try {
    const [row] = await db
      .insert(reportResourceAcls)
      .values({
        tenantId: target.tenantId ?? null,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        role: input.role,
        inheritFromFolder: input.inheritFromFolder ?? false,
        expiresAt: input.expiresAt ? parseDateTimeInput(input.expiresAt) : null,
        grantedBy: currentUserOrNull()?.userId ?? null,
      })
      .returning();
    return mapReportResourceAcl(row);
  } catch (error) {
    rethrowPgUniqueViolation(error, '该主体已拥有资源权限');
    throw error;
  }
}

async function ensureAclManageable(id: number) {
  const [aclOrUndefined] = await db
    .select()
    .from(reportResourceAcls)
    .where(reportScopedWhere(reportResourceAcls, eq(reportResourceAcls.id, id)))
    .limit(1);
  const acl = requireRow(aclOrUndefined, '资源权限不存在');
  if (acl.inheritFromFolder) await ensureFolderAclManager(acl.resourceId, acl.resourceType);
  else await ensureReportResourceAccess(acl.resourceType, acl.resourceId, 'owner');
  return acl;
}

export async function updateReportResourceAcl(
  id: number,
  input: UpdateReportResourceAclInput,
): Promise<ReportResourceAcl> {
  const current = await ensureAclManageable(id);
  if (input.inheritFromFolder !== undefined && input.inheritFromFolder !== current.inheritFromFolder) {
    throw new HTTPException(400, { message: '不能变更授权对象类型，请撤销后重新授权' });
  }
  const [rowOrUndefined] = await db
    .update(reportResourceAcls)
    .set({
      role: input.role,
      expiresAt:
        input.expiresAt === undefined ? undefined : input.expiresAt ? parseDateTimeInput(input.expiresAt) : null,
    })
    .where(eq(reportResourceAcls.id, id))
    .returning();
  const row = requireRow(rowOrUndefined, '资源权限不存在');
  return mapReportResourceAcl(row);
}

export async function revokeReportResourceAcl(id: number): Promise<void> {
  await ensureAclManageable(id);
  await db.delete(reportResourceAcls).where(eq(reportResourceAcls.id, id));
}

/**
 * 有效权限检查：省略 userId 时检查当前登录用户（沿用 ensure 语义）；
 * 指定 userId 时检查目标用户——调用方须持 report:resource:access（由契约门控），
 * 且多租户模式下只能查同租户用户（平台管理员除外），不得借此枚举其他租户授权面。
 */
export async function checkReportResourceAccess(
  resourceType: ReportResourceType,
  resourceId: number,
  requiredRole: ReportAclRole,
  targetUserId?: number,
) {
  const resource = await resolveReportResource(resourceType, resourceId);
  const caller = currentUser();
  let checkedUserId = caller.userId;
  let role: ReportAclRole | null;
  if (targetUserId === undefined) {
    role = await resolveEffectiveRole(resourceType, resource);
  } else {
    const [target] = await db
      .select({ id: users.id, tenantId: users.tenantId })
      .from(users)
      .where(eq(users.id, targetUserId))
      .limit(1);
    requireRow(target, '目标用户不存在', 404);
    if (
      appConfig.multiTenantMode &&
      !isPlatformAdmin(caller) &&
      (target.tenantId ?? null) !== (caller.tenantId ?? null)
    ) {
      throw new HTTPException(403, { message: '只能检查本租户用户的资源权限' });
    }
    checkedUserId = targetUserId;
    // 目标用户与资源不属于同一租户时 ACL/所有权都不生效（平台管理员可跨租户查询，但结论必须是 false）
    if (appConfig.multiTenantMode && (target.tenantId ?? null) !== (resource.tenantId ?? null)) {
      return { allowed: false, requiredRole, userId: checkedUserId };
    }
    role = await resolveEffectiveRoleForUser(
      resourceType,
      resource,
      targetUserId,
      await isTargetSuperAdmin(targetUserId),
    );
  }
  return {
    allowed: !!role && reportAclRoleSatisfies(role, requiredRole),
    requiredRole,
    userId: checkedUserId,
  };
}
