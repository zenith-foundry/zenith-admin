import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { lazy, Suspense, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Empty, List, Popover, Tooltip, Typography } from '@douyinfe/semi-ui';
import { Bell, Megaphone } from 'lucide-react';
import type { AdminNavigate } from './navigation';
import type { InAppMessageListItem, MyAnnouncementListItem } from '@zenith/shared/messaging';
import DateTimeText from '@/components/DateTimeText';
import SemanticStatus from '@/components/SemanticStatus';
import { emptyIllustration } from '@/components/EmptyIllustration';
import { useHeaderPopupTrigger } from '@/hooks/useHeaderPopupTrigger';
import {
  announcementKeys,
  useMarkAllMyAnnouncementsRead,
  useMarkMyAnnouncementRead,
  useMyAnnouncementDetail,
  useMyAnnouncementUnreadCount,
  usePublishedAnnouncements,
} from '@/hooks/queries/announcements';
import {
  useMarkMyInAppMessageRead,
  useMyInAppMessageUnreadCount,
  useMyInAppMessages,
} from '@/hooks/queries/in-app-messages';
import { useMarkAllInboxMessagesRead } from '@/hooks/queries/inbox';
import { markAllMessagesRead, updateMessageRead } from './utils';

const AnnouncementDetailModal = lazy(() => import('@/components/AnnouncementDetailModal'));
const MessageDetailModal = lazy(() =>
  import('./LayoutModals').then(({ MessageDetailModal }) => ({ default: MessageDetailModal })),
);

const HOVER_DELAYS = { enter: 200, leave: 300 } as const;

interface NotificationItem {
  id: number;
  title: string;
  isRead: boolean;
}

interface NotificationPopoverProps<T extends NotificationItem> {
  visible: boolean;
  setVisible: Dispatch<SetStateAction<boolean>>;
  /** 弹层打开时拉取最新列表 */
  onOpen: () => void;
  title: string;
  emptyText: string;
  items: T[];
  /** 列表项摘要文本（公告为去 HTML 后的正文，站内信为原文） */
  summaryOf: (item: T) => string;
  labelOf?: (item: T) => ReactNode;
  /** 列表项时间（原始值，由 DateTimeText 按偏好渲染） */
  timeOf: (item: T) => string | null | undefined;
  /** 点击列表项：标记已读、跳转 / 打开详情由调用方决定；弹层会先关闭 */
  onItemClick: (item: T) => void;
  /**
   * 只标记单条已读，不关闭弹层、不跳转。
   * 条目点击本身承担「打开详情」语义，带深链的消息点了就跳走，
   * 用户想清掉红点却不必打开时走这个动作。缺省则不渲染该按钮。
   */
  onMarkRead?: (item: T) => void;
  /** 一键全部已读；缺省则不渲染 */
  onMarkAllRead?: () => void;
  markAllReadLoading?: boolean;
  viewAllPath: string;
  unreadCount: number;
  navigate: AdminNavigate;
  icon: ReactNode;
  iconTitle: string;
  actionClassName: string;
}

/** 顶栏通知类悬浮弹层的公共壳：标题 → 列表 / 空态 → 「查看全部」，公告与站内信只差数据与点击行为 */
function NotificationPopover<T extends NotificationItem>({
  visible,
  setVisible,
  onOpen,
  title,
  emptyText,
  items,
  summaryOf,
  labelOf,
  timeOf,
  onItemClick,
  onMarkRead,
  onMarkAllRead,
  markAllReadLoading,
  viewAllPath,
  unreadCount,
  navigate,
  icon,
  iconTitle,
  actionClassName,
}: Readonly<NotificationPopoverProps<T>>) {
  const { popupKey, popupProps, triggerProps, tooltipEnabled } = useHeaderPopupTrigger({
    visible,
    setVisible,
    onOpen,
    hoverDelays: HOVER_DELAYS,
  });
  return (
    <Popover
      key={popupKey}
      {...popupProps}
      position="bottomRight"
      showArrow
      content={
        <div style={{ width: 360, maxHeight: 440, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          <div className="notification-popover__header">
            <span>{title}</span>
            {onMarkAllRead && unreadCount > 0 && (
              <Button
                theme="borderless"
                size="small"
                type="tertiary"
                loading={markAllReadLoading}
                onClick={onMarkAllRead}
              >
                全部已读
              </Button>
            )}
          </div>
          {items.length === 0 ? (
            <Empty {...emptyIllustration('Idle', 80)} description={emptyText} style={{ padding: '24px 0' }} />
          ) : (
            <List
              className="notification-popover__list"
              style={{ overflow: 'auto', maxHeight: 340 }}
              dataSource={items}
              renderItem={(item: T) => (
                <List.Item
                  key={item.id}
                  className="notification-popover__item"
                  style={{ padding: '10px 16px', cursor: 'pointer', opacity: item.isRead ? 0.55 : 1 }}
                  onClick={() => {
                    setVisible(false);
                    onItemClick(item);
                  }}
                  header={null}
                  main={
                    <div>
                      <div className="notification-popover__title-row">
                        <Typography.Text strong className="notification-popover__title" title={item.title}>
                          {item.title}
                        </Typography.Text>
                        {labelOf?.(item)}
                      </div>
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--semi-color-text-2)',
                          margin: '3px 0 4px',
                          maxHeight: 40,
                          overflow: 'hidden',
                          lineHeight: 1.5,
                        }}
                      >
                        {summaryOf(item)}
                      </div>
                      <div className="notification-popover__time-row">
                        <Typography.Text style={{ fontSize: 11, color: 'var(--semi-color-text-3)' }}>
                          <DateTimeText value={timeOf(item)} />
                        </Typography.Text>
                        <span className="notification-popover__read-slot">
                          {item.isRead ? (
                            <Typography.Text className="notification-popover__read-state">已读</Typography.Text>
                          ) : onMarkRead ? (
                            <Button
                              theme="borderless"
                              size="small"
                              className="notification-popover__mark-read"
                              aria-label="标为已读"
                              title="标为已读"
                              // 阻止冒泡：条目 onClick 会关闭弹层并跳转，与「只标已读」的语义冲突
                              onClick={(e) => {
                                e.stopPropagation();
                                onMarkRead(item);
                              }}
                            >
                              标为已读
                            </Button>
                          ) : null}
                        </span>
                      </div>
                    </div>
                  }
                />
              )}
            />
          )}
          <div style={{ padding: '8px 16px', borderTop: '1px solid var(--semi-color-border)', textAlign: 'center' }}>
            <Button
              theme="borderless"
              type="primary"
              size="small"
              onClick={() => {
                setVisible(false);
                navigate(viewAllPath);
              }}
            >
              查看全部
            </Button>
          </div>
        </div>
      }
    >
      <div
        className={`admin-header-action ${actionClassName}`}
        style={{ display: 'inline-flex', cursor: 'pointer' }}
        tabIndex={-1}
        {...triggerProps}
      >
        <Badge dot={unreadCount > 0} className="admin-notify-badge" style={{ zIndex: 1 }}>
          <Tooltip content={iconTitle} position="bottom" clickTriggerToHide condition={tooltipEnabled}>
            <button type="button" className="admin-theme-btn" aria-label={iconTitle}>
              {icon}
            </button>
          </Tooltip>
        </Badge>
      </div>
    </Popover>
  );
}

// 公告悬浮弹层（顶栏喇叭图标）
export function AnnouncementPopover({
  fetchRecentAnnouncements,
  setAnnouncementUnreadCount,
  navigate,
}: Readonly<{
  fetchRecentAnnouncements: () => void;
  setAnnouncementUnreadCount: (update: (count: number) => number) => void;
  navigate: AdminNavigate;
}>) {
  const queryClient = useQueryClient();
  const [visible, setVisible] = useState(false);
  const [selected, setSelected] = useState<MyAnnouncementListItem | null>(null);
  const { data: items = [] } = usePublishedAnnouncements({ enabled: visible });
  const { data: unreadCount = 0 } = useMyAnnouncementUnreadCount();
  const { data: detail } = useMyAnnouncementDetail(selected?.id, selected !== null, true);
  const markRead = useMarkMyAnnouncementRead();
  const markAllRead = useMarkAllMyAnnouncementsRead();

  return (
    <>
      <NotificationPopover
        visible={visible}
        setVisible={setVisible}
        onOpen={fetchRecentAnnouncements}
        title="最新公告"
        emptyText="暂无公告"
        items={items}
        summaryOf={(item) => item.excerpt}
        timeOf={(item) => item.publishTime ?? item.createdAt}
        onItemClick={(item) => {
          if (!item.isRead) markRead.mutate({ params: { id: item.id } });
          setSelected(item);
        }}
        onMarkRead={(item) => markRead.mutate({ params: { id: item.id } })}
        onMarkAllRead={() =>
          markAllRead.mutate(
            {},
            {
              onSuccess: () => {
                queryClient.setQueryData<MyAnnouncementListItem[]>(announcementKeys.published, (prev) =>
                  prev?.some((item) => !item.isRead) ? markAllMessagesRead(prev) : prev,
                );
                setAnnouncementUnreadCount(() => 0);
              },
            },
          )
        }
        markAllReadLoading={markAllRead.isPending}
        viewAllPath="/announcements"
        unreadCount={unreadCount}
        navigate={navigate}
        icon={<Megaphone size={16} strokeWidth={1.5} />}
        iconTitle="公告中心"
        actionClassName="admin-header-action--announce"
      />
      {selected && (
        <Suspense fallback={null}>
          <AnnouncementDetailModal
            announcement={detail ? { ...detail, isRead: selected.isRead } : { ...selected, content: selected.excerpt }}
            visible
            onClose={() => setSelected(null)}
          />
        </Suspense>
      )}
    </>
  );
}

// 站内信悬浮弹层（顶栏铃铛图标）
export function MessagePopover({
  fetchInAppMessages,
  setInAppMessages,
  setUnreadCount,
  navigate,
}: Readonly<{
  fetchInAppMessages: () => void;
  setInAppMessages: Dispatch<SetStateAction<InAppMessageListItem[]>>;
  setUnreadCount: Dispatch<SetStateAction<number>>;
  navigate: AdminNavigate;
}>) {
  const [visible, setVisible] = useState(false);
  const [selected, setSelected] = useState<InAppMessageListItem | null>(null);
  const { data: items = [] } = useMyInAppMessages({ enabled: visible });
  const { data: unreadCount = 0 } = useMyInAppMessageUnreadCount();
  const markRead = useMarkMyInAppMessageRead();
  const markAllRead = useMarkAllInboxMessagesRead();
  const markAsRead = (id: number) => {
    markRead.mutate(
      { params: { id } },
      {
        onSuccess: () => {
          setInAppMessages(updateMessageRead(id));
          setUnreadCount((count) => Math.max(0, count - 1));
        },
      },
    );
  };

  return (
    <>
      <NotificationPopover
        visible={visible}
        setVisible={setVisible}
        onOpen={fetchInAppMessages}
        title="最新站内信"
        emptyText="暂无站内信"
        items={items}
        summaryOf={(item) => item.excerpt}
        labelOf={(item) => <SemanticStatus status={item.type} />}
        timeOf={(item) => item.createdAt}
        onItemClick={(item) => {
          if (!item.isRead) markAsRead(item.id);
          if (item.link) navigate(item.link);
          else setSelected(item);
        }}
        onMarkRead={(item) => markAsRead(item.id)}
        onMarkAllRead={() =>
          markAllRead.mutate(
            { body: {} },
            {
              onSuccess: () => {
                setInAppMessages((prev) => (prev.some((item) => !item.isRead) ? markAllMessagesRead(prev) : prev));
                setUnreadCount(0);
              },
            },
          )
        }
        markAllReadLoading={markAllRead.isPending}
        viewAllPath="/inbox"
        unreadCount={unreadCount}
        navigate={navigate}
        icon={<Bell size={16} strokeWidth={1.5} />}
        iconTitle="站内信"
        actionClassName="admin-header-action--message"
      />
      {selected && (
        <Suspense fallback={null}>
          <MessageDetailModal selectedMessage={selected} setSelectedMessage={setSelected} />
        </Suspense>
      )}
    </>
  );
}
