import { and, eq, inArray, sql } from 'drizzle-orm';
import type { QueryOutputOf } from '@zenith/shared/core';
import { aiConversationContract } from '@zenith/shared/ai';
import { db } from '../../db';
import { aiMessages } from '../../db/schema';
import { requireRow } from '../../lib/db-assert';
import { formatDateTime } from '../../lib/datetime';
import { exactTenantCondition } from '../../lib/tenant';
import { ensureConversationOwner } from './ai-conversations.service';

const MESSAGE_WINDOW_SIZE = 40;

export async function listMessages(
  conversationId: number,
  { beforeId }: QueryOutputOf<typeof aiConversationContract.messages>,
) {
  const conversation = await ensureConversationOwner(conversationId);
  const start = beforeId ?? conversation.activeLeafMsgId;
  if (start === null) return { list: [], nextBeforeId: null };

  const ancestors = await db.execute<{ id: number; parent_id: number | null; depth: number }>(sql`
    with recursive path as (
      select id, parent_id, 1 as depth from ai_messages where conversation_id = ${conversationId} and id = ${start}
      union all
      select message.id, message.parent_id, path.depth + 1
      from path inner join ai_messages message on message.id = path.parent_id and message.conversation_id = ${conversationId}
      where path.depth < ${MESSAGE_WINDOW_SIZE} and message.id < path.id
    )
    select id, parent_id, depth from path order by depth desc
  `);
  if (ancestors.length === 0) return { list: [], nextBeforeId: null };
  const rows = await db
    .select({
      id: aiMessages.id,
      conversationId: aiMessages.conversationId,
      parentId: aiMessages.parentId,
      role: aiMessages.role,
      content: aiMessages.content,
      model: aiMessages.model,
      tokensInput: aiMessages.tokensInput,
      tokensOutput: aiMessages.tokensOutput,
      ttftMs: aiMessages.ttftMs,
      durationMs: aiMessages.durationMs,
      feedback: aiMessages.feedback,
      images: aiMessages.images,
      createdAt: aiMessages.createdAt,
      hasDetails: sql<boolean>`(${aiMessages.reasoning} IS NOT NULL OR ${aiMessages.trace} IS NOT NULL OR
      ${aiMessages.toolCalls} IS NOT NULL OR ${aiMessages.kbReferences} IS NOT NULL)`,
      siblings: sql<number[]>`array(select sibling.id from ai_messages sibling
      where sibling.conversation_id = ai_messages.conversation_id and sibling.role = ai_messages.role
      and (sibling.parent_id = ai_messages.parent_id or
        (sibling.parent_id is null and ai_messages.parent_id is null)) order by sibling.id)`,
    })
    .from(aiMessages)
    .where(
      and(
        eq(aiMessages.conversationId, conversationId),
        inArray(
          aiMessages.id,
          ancestors.map((row) => row.id),
        ),
      ),
    );
  const positions = new Map(ancestors.map(({ id, depth }) => [id, depth]));
  rows.sort((a, b) => (positions.get(b.id) ?? 0) - (positions.get(a.id) ?? 0));
  const nextBeforeId = ancestors[0].parent_id;
  return { list: rows.map((row) => ({ ...row, createdAt: formatDateTime(row.createdAt) })), nextBeforeId };
}

export async function getMessageDetails(conversationId: number, messageId: number) {
  const conversation = await ensureConversationOwner(conversationId);
  const [row] = await db
    .select({
      reasoning: aiMessages.reasoning,
      toolCalls: aiMessages.toolCalls,
      references: aiMessages.kbReferences,
      trace: aiMessages.trace,
    })
    .from(aiMessages)
    .where(
      and(
        eq(aiMessages.conversationId, conversationId),
        eq(aiMessages.id, messageId),
        exactTenantCondition(aiMessages.tenantId, conversation.tenantId),
      ),
    )
    .limit(1);
  return requireRow(row, '消息不存在');
}
