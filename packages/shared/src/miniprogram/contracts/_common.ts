import * as z from 'zod';
import { requiredIdQuery } from '../../core/api-schemas';

/** 列表查询必填的小程序账号范围 */
export const miniprogramAccountIdQuery = z.object({
  accountId: requiredIdQuery('小程序账号 ID'),
});

/** 路径参数：账号 ID（路径参数从字符串强转，非查询串筛选） */
const pathAccountId = z.coerce.number().int().positive();

export const miniprogramAccountIdParam = z.object({
  accountId: pathAccountId,
});

export const miniprogramSyncResultSchema = z
  .object({
    success: z.boolean(),
    created: z.int(),
    updated: z.int(),
    total: z.int(),
  })
  .meta({ id: 'MiniprogramSyncResult' });

export type MiniprogramSyncResult = z.infer<typeof miniprogramSyncResultSchema>;
