import { useState } from 'react';
import { TextArea, Toast, Typography } from '@douyinfe/semi-ui';
import { AppModal } from '@/components/AppModal';
import { sanitizeImportedPreferences, usePreferences } from '@/hooks/usePreferences';

/**
 * 导入偏好弹窗：输入文本状态收敛在弹窗内部（且由 PreferencesSheetBody 懒加载），
 * 粘贴 / 编辑大段 JSON 时只重渲染弹窗自身，不触碰后台壳层。
 */
export default function ImportPreferencesModal({
  visible,
  onClose,
}: Readonly<{
  visible: boolean;
  onClose: () => void;
}>) {
  const { setPreferences } = usePreferences();
  const [importPrefsText, setImportPrefsText] = useState('');

  const handleImportPreferences = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(importPrefsText);
    } catch {
      Toast.error('JSON 解析失败，请检查格式');
      return;
    }
    const sanitized = sanitizeImportedPreferences(
      parsed && typeof parsed === 'object' && 'overrides' in parsed ? parsed.overrides : null,
    );
    if (!sanitized) {
      Toast.error('未识别到有效的偏好设置字段');
      return;
    }
    const result = setPreferences(sanitized);
    onClose();
    if (result.applied > 0)
      Toast.success(
        `已导入 ${result.applied} 项设置${result.skipped ? `，跳过 ${result.skipped} 项系统管理设置` : ''}`,
      );
    else Toast.info('所选设置由系统管理，未导入任何修改');
  };

  return (
    <AppModal
      title="导入偏好设置"
      visible={visible}
      onCancel={onClose}
      onOk={handleImportPreferences}
      okText="导入"
      cancelText="取消"
      width={480}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <Typography.Text type="secondary" size="small">
          粘贴通过「复制偏好」复制或「导出配置文件」下载的 JSON
          配置。未知字段、非法值与系统管理项会被跳过，导入后立即生效并同步到服务器。
        </Typography.Text>
        <TextArea
          rows={10}
          value={importPrefsText}
          onChange={(v) => setImportPrefsText(v)}
          placeholder={'{\n  "overrides": {\n    "navLayout": "vertical",\n    "themeColor": "blue"\n  }\n}'}
        />
      </div>
    </AppModal>
  );
}
