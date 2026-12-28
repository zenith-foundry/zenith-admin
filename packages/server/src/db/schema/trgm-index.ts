import { index } from './pg-core';
import type { ExtraConfigColumn } from './pg-core';

/** pg_trgm GIN 索引构造器：用于全局搜索的 ILIKE 包含匹配列。 */
export function trgmIndex(name: string, column: ExtraConfigColumn) {
  return index(name).using('gin', column.op('gin_trgm_ops'));
}

export function trgmIndexPair(
  firstName: string,
  firstColumn: ExtraConfigColumn,
  secondName: string,
  secondColumn: ExtraConfigColumn,
) {
  return [trgmIndex(firstName, firstColumn), trgmIndex(secondName, secondColumn)];
}
