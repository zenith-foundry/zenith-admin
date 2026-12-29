import { and, asc, desc, eq, inArray, max } from 'drizzle-orm';
import { billingPlanSchema, billingPlanVersionSchema } from '@zenith/shared/billing';
import { HTTPException } from 'hono/http-exception';
import type { QueryOutputOf } from '@zenith/shared/core';
import {
  billingPlanContract,
  type BillingPlan,
  type BillingPlanPublic,
  type BillingPlanVersion,
  type BillingPlanVersionInput,
  type CreateBillingPlanInput,
  type UpdateBillingPlanInput,
} from '@zenith/shared/billing';
import { LICENSE_FEATURES } from '@zenith/shared/licensing';
import { db } from '../../db';
import type { DbExecutor } from '../../db/types';
import {
  billingPlanPrices,
  billingPlanVersionFeatures,
  billingPlanVersions,
  billingPlans,
  billingSubscriptions,
  type BillingPlanPriceRow,
  type BillingPlanRow,
  type BillingPlanVersionRow,
} from '../../db/schema';
import { requireRow } from '../../lib/db-assert';
import { pickEntity } from '../../lib/entity-map';
import { buildListResult } from '../../lib/list-query';
import { buildWhere, keywordCondition, withPagination } from '../../lib/where-helpers';
import { rethrowPgUniqueViolation } from '../../lib/db-errors';
import { invalidateTenantEntitlements } from '../../lib/tenant-package';
import { formatNullableDateTime } from '../../lib/datetime';

const VALID_FEATURES = new Set<string>(LICENSE_FEATURES);

function normalizeFeatures(features: string[]): string[] {
  const unique = Array.from(new Set(features));
  const invalid = unique.filter((feature) => !VALID_FEATURES.has(feature));
  if (invalid.length > 0) throw new HTTPException(400, { message: `无效的功能标识：${invalid.join(', ')}` });
  return unique;
}

function priceAmount(prices: BillingPlanPriceRow[], interval: 'month' | 'year'): number {
  return prices.find((price) => price.interval === interval)?.amount ?? 0;
}

function mapVersion(
  version: BillingPlanVersionRow,
  features: string[],
  prices: BillingPlanPriceRow[],
): BillingPlanVersion {
  const monthlyPrice = prices.find((price) => price.interval === 'month');
  const yearlyPrice = prices.find((price) => price.interval === 'year');
  const sample = monthlyPrice ?? yearlyPrice ?? prices[0];
  return pickEntity(billingPlanVersionSchemaLoose, version, {
    features,
    monthlyAmount: priceAmount(prices, 'month'),
    yearlyAmount: priceAmount(prices, 'year'),
    includedSeats: sample?.includedSeats ?? 1,
    seatUnitAmount: sample?.seatUnitAmount ?? 0,
    currency: sample?.currency ?? 'CNY',
    publishedAt: formatNullableDateTime(version.publishedAt),
  });
}

const billingPlanVersionSchemaLoose = billingPlanVersionSchema;

async function loadVersionsWithDetails(
  executor: DbExecutor,
  versionIds: number[],
): Promise<
  Map<
    number,
    {
      row: BillingPlanVersionRow;
      features: string[];
      prices: BillingPlanPriceRow[];
    }
  >
> {
  const result = new Map<number, { row: BillingPlanVersionRow; features: string[]; prices: BillingPlanPriceRow[] }>();
  if (versionIds.length === 0) return result;
  const [versionRows, featureRows, priceRows] = await Promise.all([
    executor.select().from(billingPlanVersions).where(inArray(billingPlanVersions.id, versionIds)),
    executor
      .select()
      .from(billingPlanVersionFeatures)
      .where(inArray(billingPlanVersionFeatures.planVersionId, versionIds)),
    executor
      .select()
      .from(billingPlanPrices)
      .where(inArray(billingPlanPrices.planVersionId, versionIds))
      .orderBy(asc(billingPlanPrices.interval)),
  ]);
  for (const row of versionRows) {
    result.set(row.id, {
      row,
      features: featureRows.filter((feature) => feature.planVersionId === row.id).map((feature) => feature.featureKey),
      prices: priceRows.filter((price) => price.planVersionId === row.id),
    });
  }
  return result;
}

async function latestPublishedVersionIds(executor: DbExecutor, planIds: number[]): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  if (planIds.length === 0) return map;
  const rows = await executor
    .select({ planId: billingPlanVersions.planId, id: billingPlanVersions.id, version: billingPlanVersions.version })
    .from(billingPlanVersions)
    .where(and(inArray(billingPlanVersions.planId, planIds), eq(billingPlanVersions.status, 'published')))
    .orderBy(desc(billingPlanVersions.version));
  for (const row of rows) {
    if (!map.has(row.planId)) map.set(row.planId, row.id);
  }
  return map;
}

async function attachPlanSummary(executor: DbExecutor, rows: BillingPlanRow[]): Promise<BillingPlan[]> {
  if (rows.length === 0) return [];
  const planIds = rows.map((row) => row.id);
  const [latestMap, versionCounts] = await Promise.all([
    latestPublishedVersionIds(executor, planIds),
    executor
      .select({ planId: billingPlanVersions.planId, count: max(billingPlanVersions.version) })
      .from(billingPlanVersions)
      .where(inArray(billingPlanVersions.planId, planIds))
      .groupBy(billingPlanVersions.planId),
  ]);
  const versionIds = Array.from(latestMap.values());
  const details = await loadVersionsWithDetails(executor, versionIds);
  const countMap = new Map(versionCounts.map((item) => [item.planId, Number(item.count ?? 0)]));
  return rows.map((row) => {
    const versionId = latestMap.get(row.id);
    const detail = versionId == null ? undefined : details.get(versionId);
    return pickEntity(billingPlanSchemaLoose, row, {
      description: row.description ?? null,
      remark: row.remark ?? null,
      currentVersion: detail ? mapVersion(detail.row, detail.features, detail.prices) : null,
      versionCount: countMap.get(row.id) ?? 0,
    });
  });
}

const billingPlanSchemaLoose = billingPlanSchema;

export async function listPlans(q: QueryOutputOf<typeof billingPlanContract.list>) {
  const { page, pageSize } = q;
  const where = buildWhere(
    keywordCondition(q.keyword, [billingPlans.name, billingPlans.code]),
    q.status ? eq(billingPlans.status, q.status) : undefined,
    q.visibility ? eq(billingPlans.visibility, q.visibility) : undefined,
  );
  return buildListResult({
    page,
    pageSize,
    count: () => db.$count(billingPlans, where),
    rows: () =>
      withPagination(
        db.select().from(billingPlans).where(where).orderBy(asc(billingPlans.sort), desc(billingPlans.id)).$dynamic(),
        page,
        pageSize,
      ),
    map: async (row: BillingPlanRow) => (await attachPlanSummary(db, [row]))[0],
  });
}

export async function getPlan(id: number, executor: DbExecutor = db): Promise<BillingPlan> {
  const [row] = await executor.select().from(billingPlans).where(eq(billingPlans.id, id)).limit(1);
  const plan = requireRow(row, '套餐不存在');
  return (await attachPlanSummary(executor, [plan]))[0];
}

export async function listPublicPlans(executor: DbExecutor = db): Promise<BillingPlanPublic[]> {
  const rows = await executor
    .select()
    .from(billingPlans)
    .where(and(eq(billingPlans.status, 'enabled'), eq(billingPlans.visibility, 'public')))
    .orderBy(asc(billingPlans.tier), asc(billingPlans.sort), asc(billingPlans.id));
  if (rows.length === 0) return [];
  const planIds = rows.map((row) => row.id);
  const latestMap = await latestPublishedVersionIds(executor, planIds);
  const details = await loadVersionsWithDetails(executor, Array.from(latestMap.values()));
  return rows.flatMap((row) => {
    const versionId = latestMap.get(row.id);
    const detail = versionId == null ? undefined : details.get(versionId);
    if (!detail) return [];
    return [
      {
        id: row.id,
        code: row.code,
        name: row.name,
        description: row.description ?? null,
        tier: row.tier,
        version: mapVersion(detail.row, detail.features, detail.prices),
      },
    ];
  });
}

async function insertVersion(
  executor: DbExecutor,
  planId: number,
  version: number,
  input: BillingPlanVersionInput,
  status: 'draft' | 'published',
): Promise<BillingPlanVersionRow> {
  const features = normalizeFeatures(input.features);
  const [versionRow] = await executor
    .insert(billingPlanVersions)
    .values({
      planId,
      version,
      status,
      trialDays: input.trialDays,
      quotas: input.quotas ?? null,
      publishedAt: status === 'published' ? new Date() : null,
    })
    .returning();
  if (features.length > 0) {
    await executor
      .insert(billingPlanVersionFeatures)
      .values(features.map((featureKey) => ({ planVersionId: versionRow.id, featureKey })));
  }
  const intervals: Array<{ interval: 'month' | 'year'; amount: number }> = [
    { interval: 'month', amount: input.monthlyAmount },
    { interval: 'year', amount: input.yearlyAmount },
  ];
  await executor.insert(billingPlanPrices).values(
    intervals.map(({ interval, amount }) => ({
      planVersionId: versionRow.id,
      currency: input.currency,
      interval,
      amount,
      includedSeats: input.includedSeats,
      seatUnitAmount: input.seatUnitAmount,
      status: 'enabled' as const,
    })),
  );
  return versionRow;
}

export async function createPlan(input: CreateBillingPlanInput): Promise<BillingPlan> {
  try {
    const plan = await db.transaction(async (tx) => {
      const [planRow] = await tx
        .insert(billingPlans)
        .values({
          code: input.code,
          name: input.name,
          description: input.description ?? null,
          tier: input.tier,
          visibility: input.visibility,
          sort: input.sort,
          remark: input.remark ?? null,
        })
        .returning();
      await insertVersion(tx, planRow.id, 1, input, 'published');
      return planRow;
    });
    invalidateTenantEntitlements();
    return getPlan(plan.id);
  } catch (error) {
    rethrowPgUniqueViolation(error, '套餐编码已存在');
  }
}

export async function updatePlan(id: number, input: UpdateBillingPlanInput): Promise<BillingPlan> {
  const [row] = await db
    .update(billingPlans)
    .set({
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description || null } : {}),
      ...(input.tier !== undefined ? { tier: input.tier } : {}),
      ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.sort !== undefined ? { sort: input.sort } : {}),
      ...(input.remark !== undefined ? { remark: input.remark || null } : {}),
    })
    .where(eq(billingPlans.id, id))
    .returning();
  requireRow(row, '套餐不存在');
  invalidateTenantEntitlements();
  return getPlan(id);
}

export async function publishPlanVersion(planId: number, input: BillingPlanVersionInput): Promise<BillingPlan> {
  await db.transaction(async (tx) => {
    const [plan] = await tx.select().from(billingPlans).where(eq(billingPlans.id, planId)).limit(1).for('update');
    requireRow(plan, '套餐不存在');
    const [latest] = await tx
      .select({ version: max(billingPlanVersions.version) })
      .from(billingPlanVersions)
      .where(eq(billingPlanVersions.planId, planId));
    const nextVersion = Number(latest?.version ?? 0) + 1;
    await tx
      .update(billingPlanVersions)
      .set({ status: 'retired', retiredAt: new Date() })
      .where(and(eq(billingPlanVersions.planId, planId), eq(billingPlanVersions.status, 'published')));
    await insertVersion(tx, planId, nextVersion, input, 'published');
  });
  invalidateTenantEntitlements();
  return getPlan(planId);
}

export async function deletePlan(id: number): Promise<void> {
  const bound = await db.$count(billingSubscriptions, eq(billingSubscriptions.planId, id));
  if (bound > 0) throw new HTTPException(409, { message: `该套餐存在 ${bound} 个订阅记录，无法删除` });
  const [row] = await db.delete(billingPlans).where(eq(billingPlans.id, id)).returning({ id: billingPlans.id });
  requireRow(row, '套餐不存在');
  invalidateTenantEntitlements();
}

export interface ResolvedPlanVersion {
  plan: BillingPlanRow;
  version: BillingPlanVersionRow;
  features: string[];
  prices: BillingPlanPriceRow[];
}

export async function resolvePublishedPlanVersion(
  selector: { planCode?: string; planVersionId?: number },
  executor: DbExecutor = db,
): Promise<ResolvedPlanVersion> {
  let version: BillingPlanVersionRow | undefined;
  if (selector.planVersionId != null) {
    [version] = await executor
      .select()
      .from(billingPlanVersions)
      .where(eq(billingPlanVersions.id, selector.planVersionId))
      .limit(1);
  } else if (selector.planCode) {
    const [plan] = await executor
      .select()
      .from(billingPlans)
      .where(and(eq(billingPlans.code, selector.planCode), eq(billingPlans.status, 'enabled')))
      .limit(1);
    requireRow(plan, '套餐不存在或已停用', 400);
    const [published] = await executor
      .select()
      .from(billingPlanVersions)
      .where(and(eq(billingPlanVersions.planId, plan.id), eq(billingPlanVersions.status, 'published')))
      .orderBy(desc(billingPlanVersions.version))
      .limit(1);
    version = published;
  } else {
    throw new HTTPException(400, { message: '请指定套餐' });
  }
  const versionRow = requireRow(version, '套餐版本不存在或未发布', 400);
  const [plan] = await executor.select().from(billingPlans).where(eq(billingPlans.id, versionRow.planId)).limit(1);
  const planRow = requireRow(plan, '套餐不存在', 400);
  if (planRow.status !== 'enabled') throw new HTTPException(400, { message: '套餐已停用' });
  const [features, prices] = await Promise.all([
    executor
      .select({ featureKey: billingPlanVersionFeatures.featureKey })
      .from(billingPlanVersionFeatures)
      .where(eq(billingPlanVersionFeatures.planVersionId, versionRow.id)),
    executor
      .select()
      .from(billingPlanPrices)
      .where(eq(billingPlanPrices.planVersionId, versionRow.id))
      .orderBy(asc(billingPlanPrices.interval)),
  ]);
  return { plan: planRow, version: versionRow, features: features.map((row) => row.featureKey), prices };
}

export function findPlanPrice(resolved: ResolvedPlanVersion, interval: 'month' | 'year'): BillingPlanPriceRow {
  const price = resolved.prices.find((row) => row.interval === interval && row.status === 'enabled');
  if (!price) throw new HTTPException(400, { message: '该套餐未配置所选计费周期价格' });
  return price;
}

export async function getPlanVersionById(versionId: number, executor: DbExecutor = db): Promise<ResolvedPlanVersion> {
  const [version] = await executor
    .select()
    .from(billingPlanVersions)
    .where(eq(billingPlanVersions.id, versionId))
    .limit(1);
  const versionRow = requireRow(version, '套餐版本不存在', 400);
  const [plan] = await executor.select().from(billingPlans).where(eq(billingPlans.id, versionRow.planId)).limit(1);
  const planRow = requireRow(plan, '套餐不存在', 400);
  const [features, prices] = await Promise.all([
    executor
      .select({ featureKey: billingPlanVersionFeatures.featureKey })
      .from(billingPlanVersionFeatures)
      .where(eq(billingPlanVersionFeatures.planVersionId, versionId)),
    executor
      .select()
      .from(billingPlanPrices)
      .where(eq(billingPlanPrices.planVersionId, versionId))
      .orderBy(asc(billingPlanPrices.interval)),
  ]);
  return { plan: planRow, version: versionRow, features: features.map((row) => row.featureKey), prices };
}

export async function getBillingPlanVersionEntity(
  versionId: number,
  executor: DbExecutor = db,
): Promise<BillingPlanVersion | null> {
  const [version] = await executor
    .select()
    .from(billingPlanVersions)
    .where(eq(billingPlanVersions.id, versionId))
    .limit(1);
  if (!version) return null;
  const details = await loadVersionsWithDetails(executor, [versionId]);
  const detail = details.get(versionId);
  if (!detail) return null;
  return mapVersion(detail.row, detail.features, detail.prices);
}
