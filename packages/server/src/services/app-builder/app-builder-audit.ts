import { and, desc, eq } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { db } from '../../db';
import { appBuilderApps, appBuilderAudit } from '../../db/schema';
import type { DbExecutor, DbTransaction } from '../../db/types';
import { currentUser } from '../../lib/context';
import { formatDateTime } from '../../lib/datetime';
import { publishEventInTx } from '../../lib/domain-events/publish';
import { buildListResult } from '../../lib/list-query';
import { exactTenantCondition, getEffectiveTenantId } from '../../lib/tenant';
import { withPagination } from '../../lib/where-helpers';

type AppBuilderAuditInput = {
  tenantId: number | null;
  appId: number;
  actorId: number | null;
  model?: string | null;
  recordId?: number | null;
  event: string;
};

export async function writeAppBuilderAudit(executor: DbTransaction, entry: AppBuilderAuditInput): Promise<void> {
  const [row] = await executor.insert(appBuilderAudit).values(entry).returning({ id: appBuilderAudit.id });
  if (!row) throw new Error('Failed to persist app builder audit event');
  const orderingKey =
    entry.model && entry.recordId ? `${entry.appId}:${entry.model}:${entry.recordId}` : String(entry.appId);
  await publishEventInTx(executor, {
    domain: 'app-builder',
    eventType: `app-builder.${entry.event}`,
    tenantId: entry.tenantId,
    businessKey: String(row.id),
    orderingKey,
    subjectRefs: [{ type: 'app-builder.application', key: String(entry.appId), role: 'primary' }],
    payload: {
      appId: entry.appId,
      model: entry.model ?? null,
      recordId: entry.recordId ?? null,
      actorId: entry.actorId,
    },
  });
}

async function readAppBuilderAudit(
  executor: DbExecutor,
  app: Pick<AppBuilderAuditInput, 'appId' | 'tenantId'>,
  page: number,
  pageSize: number,
) {
  const condition = and(
    eq(appBuilderAudit.appId, app.appId),
    exactTenantCondition(appBuilderAudit.tenantId, app.tenantId),
  );
  return buildListResult({
    page,
    pageSize,
    count: () => executor.$count(appBuilderAudit, condition),
    rows: () =>
      withPagination(
        executor
          .select({
            id: appBuilderAudit.id,
            model: appBuilderAudit.model,
            recordId: appBuilderAudit.recordId,
            event: appBuilderAudit.event,
            actorId: appBuilderAudit.actorId,
            createdAt: appBuilderAudit.createdAt,
          })
          .from(appBuilderAudit)
          .where(condition)
          .orderBy(desc(appBuilderAudit.id))
          .$dynamic(),
        page,
        pageSize,
      ),
    map: (item) => ({ ...item, createdAt: formatDateTime(item.createdAt) }),
  });
}

export async function listAppBuilderAudit(appId: number, page: number, pageSize: number) {
  const tenantId = getEffectiveTenantId(currentUser());
  const [app] = await db
    .select({ id: appBuilderApps.id })
    .from(appBuilderApps)
    .where(and(eq(appBuilderApps.id, appId), exactTenantCondition(appBuilderApps.tenantId, tenantId)));
  if (!app) throw new HTTPException(404, { message: '应用不存在' });
  return readAppBuilderAudit(db, { appId: app.id, tenantId }, page, pageSize);
}
