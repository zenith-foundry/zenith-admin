import { useState } from 'react';
import { Button, Space, Typography } from '@douyinfe/semi-ui';

export function useCursorPagination(query: object) {
  const key = JSON.stringify(query);
  const [navigation, setNavigation] = useState<{ key: string; cursors: string[] }>({ key, cursors: [] });
  const [countKey, setCountKey] = useState<string>();
  const cursors = navigation.key === key ? navigation.cursors : [];
  return {
    cursor: cursors.at(-1),
    hasPrevious: cursors.length > 0,
    wantsCount: countKey === key,
    count: () => setCountKey(key),
    previous: () => setNavigation({ key, cursors: cursors.slice(0, -1) }),
    next: (cursor: string) => setNavigation({ key, cursors: [...cursors, cursor] }),
    reset: () => setNavigation({ key, cursors: [] }),
  };
}

interface CursorPaginationProps {
  navigation: ReturnType<typeof useCursorPagination>;
  nextCursor: string | null;
  loading: boolean;
  counting?: boolean;
  total?: number;
}

export function CursorPagination({
  navigation,
  nextCursor,
  loading,
  counting,
  total,
}: Readonly<CursorPaginationProps>) {
  return (
    <Space wrap style={{ justifyContent: 'flex-end', width: '100%' }}>
      {total === undefined ? (
        <Button size="small" theme="borderless" loading={counting} onClick={navigation.count}>
          统计总数
        </Button>
      ) : (
        <Typography.Text type="tertiary">共 {total} 条</Typography.Text>
      )}
      <Button size="small" disabled={loading || !navigation.hasPrevious} onClick={navigation.previous}>
        上一页
      </Button>
      <Button
        size="small"
        disabled={loading || nextCursor === null}
        onClick={() => {
          if (nextCursor !== null) navigation.next(nextCursor);
        }}
      >
        下一页
      </Button>
    </Space>
  );
}
