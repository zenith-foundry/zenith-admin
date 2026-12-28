import { sql } from 'drizzle-orm';
import { analyticsUserProfiles } from '../../db/schema';
import type { DbExecutor } from '../../db/types';
import type { AnalyticsIdentityType } from '@zenith/shared/analytics';

/**
 * 行为中心：用户画像 upsert 的通用输入行。
 * 由 HTTP 采集（analytics.service.ts）与服务端权威事件（analytics-server-events.service.ts）
 * 共用，避免竞态安全的 upsert 逻辑重复实现导致两处行为漂移。
 */
export interface ProfileUpsertInput {
  tenantId: number | null;
  distinctId: string;
  identityType: AnalyticsIdentityType;
  userId: number | null;
  memberId: number | null;
  displayName: string | null;
  firstSeenAt?: Date;
  lastSeenAt?: Date;
  properties: Record<string, unknown>;
  isTest?: boolean;
}

/**
 * 批量 upsert 用户画像（tenant + distinctId 唯一）。
 *
 * 唯一索引为表达式索引（coalesce(tenant_id, 0), distinct_id），Drizzle 的
 * onConflictDoUpdate 难以直接指定该 target；改用「插入忽略冲突 + 一次批量更新」，
 * 竞态安全：并发写入即使同时插入也不会因唯一键冲突而报错，更新语句在插入是否
 * 命中冲突的两种情形下都会执行，保证画像最终一致。
 *
 * 调用方需自行按 (tenantId, distinctId) 去重（同一批次仅保留一条），本函数不做去重。
 */
export async function upsertUserProfilesBatch(executor: DbExecutor, inputs: ProfileUpsertInput[]): Promise<void> {
  if (inputs.length === 0) return;

  const now = new Date();
  const values = inputs.map((v) => ({
    tenantId: v.tenantId,
    distinctId: v.distinctId,
    identityType: v.identityType,
    userId: v.userId,
    memberId: v.memberId,
    displayName: v.displayName,
    properties: v.properties,
    isTest: v.isTest ?? false,
    firstSeenAt: v.firstSeenAt ?? now,
    lastSeenAt: v.lastSeenAt ?? v.firstSeenAt ?? now,
  }));

  await executor.insert(analyticsUserProfiles).values(values).onConflictDoNothing();
  // 冲突后的合并改为单条 UPDATE ... FROM jsonb_to_recordset，
  // 避免同一采集批次按画像逐条串行往返（采集热路径 N+1）。
  const rows = values.map((v) => ({
    tenant_id: v.tenantId,
    distinct_id: v.distinctId,
    identity_type: v.identityType,
    user_id: v.userId,
    member_id: v.memberId,
    display_name: v.displayName,
    properties: v.properties,
    is_test: v.isTest,
    first_seen_at: v.firstSeenAt.toISOString(),
    last_seen_at: v.lastSeenAt.toISOString(),
  }));
  await executor.execute(sql`
    UPDATE ${analyticsUserProfiles} AS p
    SET identity_type = CASE
          WHEN v.identity_type = 'anonymous' THEN p.identity_type
          ELSE v.identity_type::analytics_identity_type
        END,
        user_id = COALESCE(v.user_id, p.user_id),
        member_id = COALESCE(v.member_id, p.member_id),
        display_name = COALESCE(v.display_name, p.display_name),
        properties = COALESCE(p.properties, '{}'::jsonb) || COALESCE(v.properties, '{}'::jsonb),
        is_test = p.is_test AND v.is_test,
        first_seen_at = LEAST(p.first_seen_at, v.first_seen_at),
        last_seen_at = GREATEST(p.last_seen_at, v.last_seen_at),
        updated_at = now()
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS v(
      tenant_id integer,
      distinct_id text,
      identity_type text,
      user_id integer,
      member_id integer,
      display_name text,
      properties jsonb,
      is_test boolean,
      first_seen_at timestamptz,
      last_seen_at timestamptz
    )
    WHERE p.distinct_id = v.distinct_id
      AND COALESCE(p.tenant_id, 0) = COALESCE(v.tenant_id, 0)
  `);
}
