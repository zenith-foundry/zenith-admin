import { requireFirstRow } from '../../lib/db-assert';
import { eq, count, inArray } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import { CMS_INTERACTION_OTHER_PREFIX, CMS_INTERACTION_OTHER_VALUE } from '@zenith/shared/cms';
import type { CmsInteractionRepeatPolicy } from '@zenith/shared/cms';
import type { DbExecutor } from '../../db/types';
import { db } from '../../db';
import { cmsInteractions, cmsInteractionResponses } from '../../db/schema';
import type { CmsInteractionRow } from '../../db/schema';

export async function ensureCmsInteractionExists(id: number): Promise<CmsInteractionRow> {
  return requireFirstRow(
    db.select().from(cmsInteractions).where(eq(cmsInteractions.id, id)).limit(1),
    '互动问卷不存在',
  );
}

export function repeatKeyFor(
  policy: CmsInteractionRepeatPolicy,
  memberId: number | null,
  ipHash: string,
): string | null {
  if (policy === 'multiple') return null;
  if (policy === 'once_per_member') {
    if (!memberId) throw new HTTPException(401, { message: '该互动仅限登录会员参与' });
    return `m:${memberId}`;
  }
  return `i:${ipHash}`;
}

/** 「其他」答案：`__other__` 或 `__other__:自由文本` */
export function isOtherAnswer(value: string): boolean {
  return value === CMS_INTERACTION_OTHER_VALUE || value.startsWith(CMS_INTERACTION_OTHER_PREFIX);
}

/** One fact per accepted ballot, including ballots with no visible answers. */
export async function countInteractionResponses(ids: number[], executor: DbExecutor = db) {
  if (!ids.length) return new Map<number, number>();
  const parent = cmsInteractionResponses.interactionId;
  const rows = await executor
    .select({ id: parent, replies: count(cmsInteractionResponses.id) })
    .from(cmsInteractionResponses)
    .where(inArray(parent, ids))
    .groupBy(parent);
  return new Map(rows.map((row) => [row.id, row.replies]));
}

export async function hasInteractionResponses(tx: DbExecutor, id: number) {
  const [found] = await tx
    .select({ id: cmsInteractionResponses.id })
    .from(cmsInteractionResponses)
    .where(eq(cmsInteractionResponses.interactionId, id))
    .limit(1);
  return !!found;
}
