import { sql } from 'drizzle-orm';
import { appBuilderApps } from './app-builder';
import { idColumn, timestamptz, timestampColumns } from './common';
import { tenantIdColumn } from './core';
import { index, integer, jsonb, pgTable, uniqueIndex, varchar } from './pg-core';
import type { AppBuilderChangeStatus, AppBuilderFrozenPlan, AppBuilderRecordValues } from '@zenith/shared/app-builder';

export const appBuilderChanges = pgTable(
  'app_builder_changes',
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    appId: integer()
      .notNull()
      .references(() => appBuilderApps.id, { onDelete: 'cascade' }),
    model: varchar({ length: 32 }).notNull(),
    recordId: integer().notNull(),
    action: varchar({ length: 32 }).notNull(),
    releaseVersion: integer().notNull(),
    recordRevision: integer().notNull(),
    values: jsonb().$type<AppBuilderRecordValues>().notNull(),
    plan: jsonb().$type<AppBuilderFrozenPlan>(),
    workflowDefinitionId: integer(),
    workflowInstanceId: integer(),
    workflowApproverId: integer(),
    status: varchar({ length: 16 }).$type<AppBuilderChangeStatus>().notNull().default('pending'),
    revision: integer().notNull().default(1),
    requestedBy: integer().notNull(),
    decidedBy: integer(),
    decidedAt: timestamptz(),
    ...timestampColumns(),
  },
  (table) => [
    uniqueIndex('app_builder_changes_pending_record_uq')
      .on(table.appId, table.model, table.recordId)
      .where(sql`${table.status} = 'pending'`),
    index('app_builder_changes_tenant_app_idx').on(table.tenantId, table.appId, table.model, table.id),
    uniqueIndex('app_builder_changes_workflow_instance_uq').on(table.workflowInstanceId),
  ],
);

export const appBuilderAudit = pgTable(
  'app_builder_audit',
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    appId: integer()
      .notNull()
      .references(() => appBuilderApps.id, { onDelete: 'cascade' }),
    model: varchar({ length: 32 }),
    recordId: integer(),
    event: varchar({ length: 48 }).notNull(),
    actorId: integer(),
    createdAt: timestamptz().notNull().defaultNow(),
  },
  (table) => [index('app_builder_audit_tenant_app_idx').on(table.tenantId, table.appId, table.id)],
);
