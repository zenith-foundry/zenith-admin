import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';

export function seekOrder(
  field: SQLWrapper,
  id: SQLWrapper,
  valueType: 'time' | 'integer',
  ascending: boolean,
  cursor?: string,
) {
  const direction = ascending ? sql`asc` : sql`desc`;
  const comparison = ascending ? sql`>` : sql`<`;
  const orderBy = [sql`${field} ${direction} nulls last`, sql`${id} ${direction}`];
  const cursorValue =
    valueType === 'time'
      ? sql<string>`to_char(${field} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`
      : sql<string>`coalesce(${field}::text, 'null')`;
  let after: SQL | undefined;
  if (cursor) {
    const [rawId, value] = cursor.split('|');
    const rowId = Number(rawId);
    if (rowId <= 0 || rowId > 2_147_483_647 || (valueType === 'time' ? !value.endsWith('Z') : value.endsWith('Z'))) {
      throw new HTTPException(400, { message: '分页游标与当前排序不匹配' });
    }
    if (value === 'null') after = sql`${field} is null and ${id} ${comparison} ${rowId}`;
    else if (valueType === 'integer') {
      after = sql`((${field}, ${id}) ${comparison} (${value}::bigint, ${rowId}) or ${field} is null)`;
    } else after = sql`(${field}, ${id}) ${comparison} (${value}::timestamptz, ${rowId})`;
  }
  return { orderBy, after, cursorValue };
}

export function seekPageResult<Row extends { id: number; cursorValue: string }, Item>(
  rows: Row[],
  pageSize: number,
  map: (row: Row) => Item,
  total?: number,
) {
  const last = rows[pageSize - 1];
  return {
    list: rows.slice(0, pageSize).map(map),
    nextCursor: rows.length > pageSize ? `${last.id}|${last.cursorValue}` : null,
    ...(total === undefined ? {} : { total }),
  };
}
