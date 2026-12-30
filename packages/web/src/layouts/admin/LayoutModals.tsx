import { PasswordInput } from '@/components/PasswordInput';
import { Toast } from '@douyinfe/semi-ui';
import { AppModal } from '@/components/AppModal';
import type { InAppMessageListItem } from '@zenith/shared/messaging';
import { useMyInAppMessageDetail } from '@/hooks/queries/in-app-messages';
import type { UserPreferences } from '@/hooks/usePreferences';
import DateTimeText from '@/components/DateTimeText';

// 锁屏密码设置 Modal
export function LockPasswordModal({
  lockPasswordModalMode,
  lockPasswordModalVisible,
  setLockPasswordModalVisible,
  newLockPassword,
  setNewLockPassword,
  confirmLockPassword,
  setConfirmLockPassword,
  setLockPassword,
  setPreferences,
}: Readonly<{
  lockPasswordModalMode: 'set' | 'change';
  lockPasswordModalVisible: boolean;
  setLockPasswordModalVisible: (visible: boolean) => void;
  newLockPassword: string;
  setNewLockPassword: (value: string) => void;
  confirmLockPassword: string;
  setConfirmLockPassword: (value: string) => void;
  setLockPassword: (password: string) => void;
  setPreferences: (prefs: Partial<UserPreferences>) => void;
}>) {
  return (
    <AppModal
      title={lockPasswordModalMode === 'set' ? '设置锁屏密码' : '修改锁屏密码'}
      visible={lockPasswordModalVisible}
      onCancel={() => {
        setLockPasswordModalVisible(false);
        setNewLockPassword('');
        setConfirmLockPassword('');
      }}
      onOk={() => {
        if (!newLockPassword) {
          Toast.warning('请输入密码');
          return;
        }
        if (newLockPassword.length < 4) {
          Toast.warning('密码长度不能少于 4 位');
          return;
        }
        if (newLockPassword !== confirmLockPassword) {
          Toast.warning('两次输入的密码不一致');
          return;
        }
        setLockPassword(newLockPassword);
        setPreferences({ enableLockScreen: true });
        setLockPasswordModalVisible(false);
        setNewLockPassword('');
        setConfirmLockPassword('');
        Toast.success(lockPasswordModalMode === 'set' ? '锁屏密码设置成功' : '锁屏密码修改成功');
      }}
      okText="确定"
      cancelText="取消"
      closeOnEsc
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <PasswordInput
          placeholder="请输入密码（至少 4 位）"
          value={newLockPassword}
          onChange={(v) => setNewLockPassword(v)}
        />
        <PasswordInput
          placeholder="请再次输入密码"
          value={confirmLockPassword}
          onChange={(v) => setConfirmLockPassword(v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              (
                e.currentTarget
                  .closest('.semi-modal')
                  ?.querySelector('.semi-button-primary') as HTMLButtonElement | null
              )?.click();
            }
          }}
        />
      </div>
    </AppModal>
  );
}

// 消息详情 Modal
export function MessageDetailModal({
  selectedMessage,
  setSelectedMessage,
}: Readonly<{
  selectedMessage: InAppMessageListItem | null;
  setSelectedMessage: (message: InAppMessageListItem | null) => void;
}>) {
  // 列表只带导语：打开时拉全文，失败回退导语
  const detailQuery = useMyInAppMessageDetail(selectedMessage?.id, selectedMessage !== null);
  const content = detailQuery.data?.content ?? selectedMessage?.excerpt ?? '';
  return (
    <AppModal
      title={selectedMessage?.title ?? ''}
      visible={selectedMessage !== null}
      onCancel={() => setSelectedMessage(null)}
      footer={null}
      width={640}
      closeOnEsc
    >
      {selectedMessage && (
        <div>
          <div style={{ marginBottom: 12, color: 'var(--semi-color-text-3)', fontSize: 12 }}>
            {selectedMessage.senderName ?? '系统'} · <DateTimeText value={selectedMessage.createdAt} />
          </div>
          <div style={{ lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>{content}</div>
        </div>
      )}
    </AppModal>
  );
}
