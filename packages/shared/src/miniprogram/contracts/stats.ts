import * as z from 'zod';
import { defineContract, op } from '../../core/contract';
import { syncMiniprogramStatsSchema } from '../validation';
import { miniprogramAccountIdQuery } from './_common';

// ─── 实体 ────────────────────────────────────────────────────────────────────

export const miniprogramStatsSummaryItemSchema = z
  .object({
    refDate: z.string().meta({ description: '日期 YYYY-MM-DD' }),
    visitTotal: z.int().meta({ description: '累计访问人数' }),
    shareUser: z.int().meta({ description: '分享人数' }),
    imageUser: z.int().meta({ description: '图片素材分享人数' }),
    articleUser: z.int().meta({ description: '文章分享人数' }),
  })
  .meta({ id: 'MiniprogramStatsSummaryItem' });

export type MiniprogramStatsSummaryItem = z.infer<typeof miniprogramStatsSummaryItemSchema>;

export const miniprogramStatsRetentionItemSchema = z
  .object({
    key: z.string(),
    value: z.number(),
  })
  .meta({ id: 'MiniprogramStatsRetentionItem' });

export type MiniprogramStatsRetentionItem = z.infer<typeof miniprogramStatsRetentionItemSchema>;

export const miniprogramStatsRetentionSchema = z
  .object({
    newUser: z.array(miniprogramStatsRetentionItemSchema),
    activeUser: z.array(miniprogramStatsRetentionItemSchema),
  })
  .meta({ id: 'MiniprogramStatsRetention' });

export type MiniprogramStatsRetention = z.infer<typeof miniprogramStatsRetentionSchema>;

export const miniprogramStatsPageItemSchema = z
  .object({
    pagePath: z.string(),
    pv: z.int(),
    uv: z.int(),
    stayTime: z.number(),
    sharePv: z.int(),
    shareUv: z.int(),
  })
  .meta({ id: 'MiniprogramStatsPageItem' });

export type MiniprogramStatsPageItem = z.infer<typeof miniprogramStatsPageItemSchema>;

export const miniprogramStatsSnapshotSchema = z
  .object({
    id: z.int(),
    accountId: z.int(),
    startDate: z.string(),
    endDate: z.string(),
    summary: z.array(miniprogramStatsSummaryItemSchema),
    retention: miniprogramStatsRetentionSchema,
    pages: z.array(miniprogramStatsPageItemSchema),
    fetchedAt: z.string(),
    createdAt: z.string(),
  })
  .meta({ id: 'MiniprogramStatsSnapshot' });

export type MiniprogramStatsSnapshot = z.infer<typeof miniprogramStatsSnapshotSchema>;

export const miniprogramStatsLatestSchema = z
  .object({
    snapshot: miniprogramStatsSnapshotSchema.nullable(),
  })
  .meta({ id: 'MiniprogramStatsLatest' });

export type MiniprogramStatsLatest = z.infer<typeof miniprogramStatsLatestSchema>;

// ─── 契约 ────────────────────────────────────────────────────────────────────

export const miniprogramStatsContract = defineContract(
  '/api/miniprogram/stats',
  {
    latest: op.get('/latest', {
      access: { permission: 'miniprogram:stats:view' },
      query: miniprogramAccountIdQuery,
      response: miniprogramStatsLatestSchema,
      summary: '获取最近一次官方数据统计快照',
    }),
    sync: op.post('/sync', {
      command: { type: 'miniprogram.stats.sync', execution: 'durable', idempotency: 'required' },
      access: { permission: 'miniprogram:stats:sync' },
      audit: '同步小程序官方数据统计',
      body: syncMiniprogramStatsSchema,
      response: miniprogramStatsSnapshotSchema,
      summary: '同步官方 datacube 数据（访问趋势 / 留存 / 页面访问）',
    }),
  },
  { auditModule: '小程序数据统计', tags: ['小程序数据统计'] },
);
