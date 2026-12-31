/**
 * 独立应用搭建平台（app-builder 域）持久化元数据。
 *
 * 业务记录本身存放在编译器按「每安装（应用）每模型」生成的强类型物理表中
 * （`app_builder.ab_<appId>_<modelKey>`，由 `services/app-builder/app-builder-compiler.ts` 生成），
 * 这里只保存应用草稿、不可变发布版本与物理表注册信息，全部属于严格租户表。
 */
import type {
  AppBuilderAction,
  AppBuilderDefinition,
  AppBuilderField,
  AppBuilderMigrationPlan,
  AppBuilderPolicy,
  AppBuilderView,
} from '@zenith/shared/app-builder';
import { index, integer, jsonb, pgTable, unique, varchar } from './pg-core';
import { idColumn, timestamptz, timestampColumns } from './common';
import { auditColumns, tenantIdColumn } from './core';
import { asyncTasks } from './tasks';
import type { AppBuilderDelivery, AppBuilderPublicationInput } from '@zenith/shared/app-builder';

/** 编译后的字段元数据：`column` 是编译器生成并经过白名单校验的物理列名。 */
export interface AppBuilderCompiledField extends Omit<AppBuilderField, 'key' | 'label'> {
  key: string;
  label: string;
  column: string;
}

export interface AppBuilderCompiledModel {
  key: string;
  label: string;
  tableName: string;
  fields: AppBuilderCompiledField[];
  views: AppBuilderView[];
  policies: AppBuilderPolicy[];
  actions: AppBuilderAction[];
}

/** 发布时冻结的物理布局快照；运行时只信发布版本里的这份清单。 */
export interface AppBuilderCompiledManifest {
  compilerVersion: 1;
  appId: number;
  models: AppBuilderCompiledModel[];
}

export interface AppBuilderRecoverySource {
  model: AppBuilderCompiledModel;
  fields: string[];
  removedModel: boolean;
}

export const appBuilderApps = pgTable(
  'app_builder_apps',
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    key: varchar({ length: 32 }).notNull(),
    name: varchar({ length: 100 }).notNull(),
    /** 草稿定义（结构由共享 schema 校验，语义在 validate / publish 时校验）。 */
    draft: jsonb().$type<AppBuilderDefinition>().notNull(),
    draftDelivery: jsonb().$type<AppBuilderDelivery>(),
    /** 草稿乐观锁修订号，每次 saveDraft / 发布相关元数据更新都会递增。 */
    revision: integer().notNull().default(1),
    /** 当前生效的不可变发布版本号；null 表示尚未发布。 */
    activeVersion: integer(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    unique('app_builder_apps_tenant_key_unique').on(t.tenantId, t.key).nullsNotDistinct(),
    index('app_builder_apps_tenant_idx').on(t.tenantId),
  ],
);

export type AppBuilderAppRow = typeof appBuilderApps.$inferSelect;
export type NewAppBuilderApp = typeof appBuilderApps.$inferInsert;

export const appBuilderReleases = pgTable(
  'app_builder_releases',
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    appId: integer()
      .notNull()
      .references(() => appBuilderApps.id, { onDelete: 'cascade' }),
    version: integer().notNull(),
    /** 发布所基于的应用草稿修订号（发布成功后应用 revision 会再 +1，避免同修订重复发布）。 */
    revision: integer().notNull(),
    /** 发布时冻结的完整定义。 */
    definition: jsonb().$type<AppBuilderDefinition>().notNull(),
    /** 编译器生成的物理表 / 列清单，运行时读取。 */
    manifest: jsonb().$type<AppBuilderCompiledManifest>().notNull(),
    checksum: varchar({ length: 64 }).notNull(),
    migration: jsonb().$type<AppBuilderMigrationPlan>(),
    recovery: jsonb().$type<AppBuilderRecoverySource[]>(),
    restoredFrom: integer(),
    publicationTaskId: integer(),
    delivery: jsonb().$type<AppBuilderDelivery>(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    unique('app_builder_releases_app_version_unique').on(t.appId, t.version),
    unique('app_builder_releases_publication_task_unique').on(t.publicationTaskId),
    index('app_builder_releases_tenant_app_idx').on(t.tenantId, t.appId),
  ],
);

export type AppBuilderReleaseRow = typeof appBuilderReleases.$inferSelect;
export type NewAppBuilderRelease = typeof appBuilderReleases.$inferInsert;

export const appBuilderModelTables = pgTable(
  'app_builder_model_tables',
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    appId: integer()
      .notNull()
      .references(() => appBuilderApps.id, { onDelete: 'cascade' }),
    modelKey: varchar({ length: 32 }).notNull(),
    /** 形如 `ab_<appId>_<modelKey>`，只允许编译器生成的白名单标识。 */
    tableName: varchar({ length: 63 }).notNull(),
    /** 当前已落地到物理表的模型布局（字段 / 类型 / 约束 / 关系）。 */
    model: jsonb().$type<AppBuilderCompiledModel>().notNull(),
    /** 最近一次完成物理迁移的发布版本。 */
    releaseVersion: integer().notNull(),
    ...auditColumns(),
    ...timestampColumns(),
  },
  (t) => [
    unique('app_builder_model_tables_app_model_unique').on(t.appId, t.modelKey),
    unique('app_builder_model_tables_table_name_unique').on(t.tableName),
    index('app_builder_model_tables_tenant_idx').on(t.tenantId),
  ],
);

export type AppBuilderModelTableRow = typeof appBuilderModelTables.$inferSelect;
export type NewAppBuilderModelTable = typeof appBuilderModelTables.$inferInsert;

export const appBuilderRecoveryRows = pgTable(
  'app_builder_recovery_rows',
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    appId: integer()
      .notNull()
      .references(() => appBuilderApps.id, { onDelete: 'cascade' }),
    version: integer().notNull(),
    modelKey: varchar({ length: 32 }).notNull(),
    recordId: integer().notNull(),
    snapshot: jsonb().notNull(),
    createdAt: timestamptz().defaultNow().notNull(),
  },
  (table) => [unique('app_builder_recovery_row_unique').on(table.appId, table.version, table.modelKey, table.recordId)],
);

export const appBuilderPublicationInputs = pgTable(
  'app_builder_publication_inputs',
  {
    id: idColumn(),
    tenantId: tenantIdColumn(),
    appId: integer()
      .notNull()
      .references(() => appBuilderApps.id, { onDelete: 'cascade' }),
    taskId: integer()
      .notNull()
      .references(() => asyncTasks.id, { onDelete: 'cascade' }),
    input: jsonb().$type<AppBuilderPublicationInput>().notNull(),
    createdAt: timestamptz().defaultNow().notNull(),
  },
  (table) => [unique('app_builder_publication_inputs_task_unique').on(table.taskId)],
);
