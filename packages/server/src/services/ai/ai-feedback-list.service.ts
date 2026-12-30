import { desc, eq, isNotNull, sql } from 'drizzle-orm';
import { buildListResult } from '../../lib/list-query';
import { db } from '../../db';
import { aiConversations, aiMessages, users } from '../../db/schema';
import { formatDateTime, formatNullableDateTime } from '../../lib/datetime';
import { buildWhere, dateRangeConditions, withPagination } from '../../lib/where-helpers';
import type { QueryOutputOf } from '@zenith/shared/core';
import { aiConversationContract } from '@zenith/shared/ai';

/**
 * 反馈 / 审计列表的消息投影：排除 reasoning / trace / toolCalls / kbReferences / images 大列，
 * 正文 SQL 截断为导语，trace 只回 hasTrace 标记（全文经上下文接口拉取）。
 */
export const feedbackListMessageColumns = {
  id: aiMessages.id,
  conversationId: aiMessages.conversationId,
  parentId: aiMessages.parentId,
  role: aiMessages.role,
  content: sql<string>`left(${aiMessages.content}, 500)`,
  model: aiMessages.model,
  tokensInput: aiMessages.tokensInput,
  tokensOutput: aiMessages.tokensOutput,
  ttftMs: aiMessages.ttftMs,
  durationMs: aiMessages.durationMs,
  feedback: aiMessages.feedback,
  feedbackReason: aiMessages.feedbackReason,
  feedbackStatus: aiMessages.feedbackStatus,
  feedbackRemark: aiMessages.feedbackRemark,
  feedbackHandledAt: aiMessages.feedbackHandledAt,
  hasTrace: sql<boolean>`${aiMessages.trace} is not null and jsonb_array_length(${aiMessages.trace}) > 0`,
  createdAt: aiMessages.createdAt,
};

type FeedbackListMessageRow = {
  id: number;
  conversationId: number;
  parentId: number | null;
  role: typeof aiMessages.$inferSelect.role;
  content: string;
  model: string | null;
  tokensInput: number;
  tokensOutput: number;
  ttftMs: number | null;
  durationMs: number | null;
  feedback: number | null;
  feedbackReason: string | null;
  feedbackStatus: typeof aiMessages.$inferSelect.feedbackStatus;
  feedbackRemark: string | null;
  feedbackHandledAt: Date | null;
  hasTrace: boolean;
  createdAt: Date;
};

export function mapFeedbackListMessage(row: FeedbackListMessageRow) {
  return {
    id: row.id,
    conversationId: row.conversationId,
    parentId: row.parentId,
    role: row.role,
    content: row.content,
    model: row.model,
    tokensInput: row.tokensInput,
    tokensOutput: row.tokensOutput,
    ttftMs: row.ttftMs,
    durationMs: row.durationMs,
    feedback: row.feedback,
    feedbackReason: row.feedbackReason,
    feedbackStatus: row.feedbackStatus,
    feedbackRemark: row.feedbackRemark,
    feedbackHandledAt: formatNullableDateTime(row.feedbackHandledAt),
    hasTrace: row.hasTrace,
    createdAt: formatDateTime(row.createdAt),
  };
}

/**
 * 管理员：列出所有有反馈的 assistant 消息（分页，支持按反馈类型/处理状态/模型/时间范围筛选），
 * 附带反馈人、所属会话标题与该回复之前最近一条用户提问。
 */
export type AiFeedbackFilterQuery = QueryOutputOf<typeof aiConversationContract.feedbackExport>;

export async function listFeedbackMessages(params: QueryOutputOf<typeof aiConversationContract.feedbackList>) {
  const { page, pageSize } = params;
  const where = feedbackConds(params);
  const listQuery = feedbackListSelect().where(where).orderBy(desc(aiMessages.createdAt), desc(aiMessages.id));
  return buildListResult({
    page: page,
    pageSize: pageSize,
    count: () => db.$count(aiMessages, where),
    rows: () => withPagination(listQuery.$dynamic(), page, pageSize),
    map: mapFeedbackListRow,
  });
}

export function feedbackConds(params: AiFeedbackFilterQuery) {
  const model = params.model?.trim();
  const feedback = params.feedback ? (Number(params.feedback) as 1 | -1) : undefined;
  return buildWhere(
    isNotNull(aiMessages.feedback),
    eq(aiMessages.role, 'assistant'),
    feedback ? eq(aiMessages.feedback, feedback) : undefined,
    params.status ? eq(aiMessages.feedbackStatus, params.status) : undefined,
    model ? eq(aiMessages.model, model) : undefined,
    ...dateRangeConditions(aiMessages.createdAt, params.startDate, params.endDate),
  );
}

/** 该 assistant 消息之前最近一条 user 提问（列表版：截断导语，与 feedbackSelect 的全文版供导出共用条件） */
const QUESTION_EXPR_LIST = sql<string | null>`(
  select left(um.content, 500) from ai_messages um
  where um.conversation_id = ${aiMessages.conversationId}
    and um.role = 'user'
    and um.id < ${aiMessages.id}
  order by um.id desc
  limit 1
)`;

function feedbackListSelect() {
  return db
    .select({
      message: feedbackListMessageColumns,
      conversationTitle: aiConversations.title,
      userId: aiConversations.userId,
      username: users.username,
      nickname: users.nickname,
      question: QUESTION_EXPR_LIST,
    })
    .from(aiMessages)
    .leftJoin(aiConversations, eq(aiMessages.conversationId, aiConversations.id))
    .leftJoin(users, eq(aiConversations.userId, users.id));
}

type FeedbackListRow = {
  message: FeedbackListMessageRow;
  conversationTitle: string | null;
  userId: number | null;
  username: string | null;
  nickname: string | null;
  question: string | null;
};

function mapFeedbackListRow(row: FeedbackListRow) {
  return {
    ...mapFeedbackListMessage(row.message),
    conversationTitle: row.conversationTitle ?? null,
    userId: row.userId ?? null,
    username: row.username ?? null,
    nickname: row.nickname ?? null,
    question: row.question ?? null,
  };
}
