import {
  workflowDefinitionContract,
  workflowDefinitionListItemSchema,
  workflowPublishedDefinitionSchema,
} from '@zenith/shared/workflow';
import { pickEntity } from '../../lib/entity-map';
import type { QueryOutputOf } from '@zenith/shared/core';
import { getWorkflowDefinitionBusinessAdapter } from '../../lib/workflow-business';
import { workflowDefinitions, users, userRoles } from '../../db/schema';
import { formatTimestamps } from '../../lib/datetime';
import type { WorkflowFormSchema, WorkflowCustomFormConfig, WorkflowFormType } from '@zenith/shared/workflow';
import { asc, desc, eq, ne, sql } from 'drizzle-orm';
import { buildWhere, keywordCondition } from '../../lib/where-helpers';
import { db } from '../../db';
import { pageOffset } from '../../lib/pagination';
import { tenantCondition } from '../../lib/tenant';
import { buildListResult } from '../../lib/list-query';
import { requireRow } from '../../lib/db-assert';
import { sanitizeFlowDataForRead } from '@zenith/workflow-engine/workflow-flow-normalize';
import { HTTPException } from 'hono/http-exception';
import { currentUser } from '../../lib/context';

export function mapDefinition(
  row: typeof workflowDefinitions.$inferSelect & {
    category?: { name: string | null; color: string | null; icon: string | null } | null;
    form?: { name: string | null; schema: unknown; tenantId: number | null } | null;
    printTemplate?: { name: string } | null;
  },
  createdByName?: string | null,
) {
  const design = getWorkflowDefinitionBusinessAdapter({
    formType: row.formType ?? 'designer',
    customForm: row.customForm as WorkflowCustomFormConfig | null,
  })?.definitionDesign;
  const initiatorScopeIds = Array.isArray(row.initiatorScopeIds)
    ? row.initiatorScopeIds.map(Number).filter((v) => Number.isInteger(v) && v > 0)
    : null;
  const form = row.form?.tenantId === row.tenantId ? row.form : null;
  const formSchema = (form?.schema ?? null) as WorkflowFormSchema | null;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    categoryId: row.categoryId ?? null,
    initiatorScopeType: (row.initiatorScopeType ?? 'all') as 'all' | 'users' | 'departments' | 'roles',
    initiatorScopeIds,
    categoryName: row.category?.name ?? null,
    categoryColor: row.category?.color ?? null,
    categoryIcon: row.category?.icon ?? null,
    flowData: design
      ? design.normalizeFlow(sanitizeFlowDataForRead(row.flowData))
      : sanitizeFlowDataForRead(row.flowData),
    ...(design ? { designPolicy: { description: design.description, lockedSettings: design.lockedSettings } } : {}),
    formId: row.formId ?? null,
    formName: form?.name ?? null,
    formFields: formSchema?.fields ?? null,
    formSettings: formSchema?.settings ?? null,
    formType: (row.formType ?? 'designer') as WorkflowFormType,
    customForm: (row.customForm ?? null) as WorkflowCustomFormConfig | null,
    printTemplateId: row.printTemplateId ?? null,
    printTemplateName: row.printTemplate?.name ?? null,
    status: row.status,
    version: row.version,
    tenantId: row.tenantId,
    createdBy: row.createdBy ?? null,
    updatedBy: row.updatedBy ?? null,
    createdByName: createdByName ?? null,
    ...formatTimestamps(row),
  };
}

/**
 * 列表行映射：行由 `columns` 投影排除 flowData / customForm，表单只取 name（不取 schema），
 * 因此只能走列表 schema 投影，不能复用全量 mapDefinition。
 */
export function mapDefinitionListItem(
  row: {
    id: number;
    name: string;
    description: string | null;
    categoryId: number | null;
    initiatorScopeType: string;
    initiatorScopeIds: unknown;
    formId: number | null;
    formType: string;
    printTemplateId: number | null;
    status: typeof workflowDefinitions.$inferSelect.status;
    version: number;
    tenantId: number | null;
    createdBy: number | null;
    updatedBy: number | null;
    createdAt: Date;
    updatedAt: Date;
    category?: { name: string | null; color: string | null; icon: string | null } | null;
    form?: { name: string | null; tenantId: number | null } | null;
    printTemplate?: { name: string } | null;
  },
  createdByName?: string | null,
) {
  const form = row.form?.tenantId === row.tenantId ? row.form : null;
  return pickEntity(workflowDefinitionListItemSchema, row, {
    initiatorScopeType: (row.initiatorScopeType ?? 'all') as 'all' | 'users' | 'departments' | 'roles',
    initiatorScopeIds: Array.isArray(row.initiatorScopeIds)
      ? row.initiatorScopeIds.map(Number).filter((v) => Number.isInteger(v) && v > 0)
      : null,
    categoryName: row.category?.name ?? null,
    categoryColor: row.category?.color ?? null,
    categoryIcon: row.category?.icon ?? null,
    formName: form?.name ?? null,
    formType: (row.formType ?? 'designer') as WorkflowFormType,
    printTemplateName: row.printTemplate?.name ?? null,
    createdByName: createdByName ?? null,
  });
}

/** 可发起卡片行映射：只投影卡片 schema 的键，发起作用域字段不外泄。 */
export function mapPublishedDefinition(row: {
  id: number;
  name: string;
  description: string | null;
  categoryId: number | null;
  formType: string;
  status: typeof workflowDefinitions.$inferSelect.status;
  customForm?: unknown;
  category?: { name?: string | null; color: string | null; icon: string | null } | null;
}) {
  const customCreateComponent =
    row.customForm != null && typeof row.customForm === 'object'
      ? ((row.customForm as { createComponent?: unknown }).createComponent ?? null)
      : null;
  return pickEntity(workflowPublishedDefinitionSchema, row, {
    customCreateComponent: typeof customCreateComponent === 'string' ? customCreateComponent : null,
    categoryName: row.category?.name ?? null,
    categoryColor: row.category?.color ?? null,
    categoryIcon: row.category?.icon ?? null,
    formType: (row.formType ?? 'designer') as WorkflowFormType,
  });
}

export type WorkflowInitiatorScopeType = 'all' | 'users' | 'departments' | 'roles';

export function normalizeScopeIds(ids: unknown): number[] {
  if (!Array.isArray(ids)) return [];
  return ids.map(Number).filter((v) => Number.isInteger(v) && v > 0);
}

function canUserInitiateByScope(
  definition: Pick<typeof workflowDefinitions.$inferSelect, 'initiatorScopeType' | 'initiatorScopeIds'>,
  me: { userId: number; departmentId: number | null; roleIds: number[] },
): boolean {
  const scopeType = (definition.initiatorScopeType ?? 'all') as WorkflowInitiatorScopeType;
  const ids = normalizeScopeIds(definition.initiatorScopeIds);
  if (scopeType === 'all') return true;
  if (ids.length === 0) return false;
  if (scopeType === 'users') return ids.includes(me.userId);
  if (scopeType === 'departments') return me.departmentId != null && ids.includes(me.departmentId);
  if (scopeType === 'roles') return me.roleIds.some((id) => ids.includes(id));
  return false;
}

export async function listDefinitions(query: QueryOutputOf<typeof workflowDefinitionContract.list>) {
  const user = currentUser();
  const { page, pageSize, keyword, status, formType, categoryId } = query;
  const where = buildWhere(
    tenantCondition(workflowDefinitions, user),
    keywordCondition(keyword, [workflowDefinitions.name]),
    status ? eq(workflowDefinitions.status, status) : undefined,
    formType ? eq(workflowDefinitions.formType, formType) : undefined,
    categoryId ? eq(workflowDefinitions.categoryId, categoryId) : undefined,
  );
  return buildListResult({
    page,
    pageSize,
    count: () => db.$count(workflowDefinitions, where),
    rows: () =>
      db.query.workflowDefinitions.findMany({
        // 列表投影：排除 flowData / customForm 重型 jsonb，表单关联不取 schema
        columns: {
          id: true,
          name: true,
          description: true,
          categoryId: true,
          initiatorScopeType: true,
          initiatorScopeIds: true,
          formId: true,
          formType: true,
          printTemplateId: true,
          status: true,
          version: true,
          tenantId: true,
          createdBy: true,
          updatedBy: true,
          createdAt: true,
          updatedAt: true,
        },
        where,
        with: {
          createdByUser: { columns: { nickname: true } },
          category: { columns: { name: true, color: true, icon: true } },
          form: { columns: { name: true, tenantId: true } },
          printTemplate: { columns: { name: true } },
        },
        orderBy: query.sortBy
          ? [
              sql`${query.sortOrder === 'asc' ? asc(workflowDefinitions[query.sortBy]) : desc(workflowDefinitions[query.sortBy])} nulls last`,
              desc(workflowDefinitions.id),
            ]
          : desc(workflowDefinitions.id),
        limit: pageSize,
        offset: pageOffset(page, pageSize),
      }),
    map: (r) => mapDefinitionListItem(r, r.createdByUser?.nickname ?? null),
  });
}

async function loadInitiatorInfo() {
  const user = currentUser();
  const [me, roleRows] = await Promise.all([
    db.select({ departmentId: users.departmentId }).from(users).where(eq(users.id, user.userId)).limit(1),
    db.select({ roleId: userRoles.roleId }).from(userRoles).where(eq(userRoles.userId, user.userId)),
  ]);
  return {
    userId: user.userId,
    departmentId: me[0]?.departmentId ?? null,
    roleIds: roleRows.map((r) => r.roleId),
  };
}

export async function listPublishedDefinitions(query: QueryOutputOf<typeof workflowDefinitionContract.published>) {
  const user = currentUser();
  const [rows, meInfo] = await Promise.all([
    db.query.workflowDefinitions.findMany({
      // 卡片投影：只取展示字段 + 发起作用域（JS 过滤用，不外泄）
      columns: {
        id: true,
        name: true,
        description: true,
        categoryId: true,
        initiatorScopeType: true,
        initiatorScopeIds: true,
        formType: true,
        status: true,
        customForm: true,
      },
      where: buildWhere(
        eq(workflowDefinitions.status, 'published'),
        ne(workflowDefinitions.formType, 'external'),
        tenantCondition(workflowDefinitions, user),
        keywordCondition(query.keyword, [workflowDefinitions.name]),
      ),
      with: {
        category: { columns: { name: true, color: true, icon: true } },
      },
      orderBy: desc(workflowDefinitions.updatedAt),
      limit: query.limit,
    }),
    loadInitiatorInfo(),
  ]);
  return rows.filter((r) => canUserInitiateByScope(r, meInfo)).map((r) => mapPublishedDefinition(r));
}

/** 单个可发起流程的完整定义（发起页表单结构）；口径与 listPublishedDefinitions 一致，详情权限不足的发起人经此读取。 */
export async function getPublishedDefinition(id: number) {
  const user = currentUser();
  const row = requireRow(
    await db.query.workflowDefinitions.findFirst({
      where: buildWhere(
        eq(workflowDefinitions.id, id),
        eq(workflowDefinitions.status, 'published'),
        ne(workflowDefinitions.formType, 'external'),
        tenantCondition(workflowDefinitions, user),
      ),
      with: {
        category: { columns: { name: true, color: true, icon: true } },
        form: { columns: { name: true, schema: true, tenantId: true } },
        printTemplate: { columns: { name: true } },
      },
    }),
    '流程不存在或未发布',
  );
  const meInfo = await loadInitiatorInfo();
  if (!canUserInitiateByScope(row, meInfo)) throw new HTTPException(404, { message: '流程不存在或未发布' });
  return mapDefinition(row);
}
