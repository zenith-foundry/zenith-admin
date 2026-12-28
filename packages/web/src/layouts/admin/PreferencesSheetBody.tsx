import { lazy, memo, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { Toast } from '@douyinfe/semi-ui';
import type { PreferencePath } from '@zenith/shared/preferences';
import { KeywordInput } from '@/components/search-filters';
import { usePreferences, type NavLayout, type UserPreferences } from '@/hooks/usePreferences';
import type { ThemeMode } from '@/hooks/useTheme';
import { copyTextWithToast } from '@/utils/clipboard';
import { downloadBlob } from '@/utils/download';
import { preferenceSearchMatches } from './preference-search';
import {
  PrefsActionsSection,
  PrefsAppearanceSection,
  PrefsGeneralSection,
  PrefsLayoutSection,
  PrefsNavToolbarSection,
  PrefsSidebarSection,
  PrefsTableSection,
  PrefsTabsSection,
} from './PreferencesSections';

const ImportPreferencesModal = lazy(() => import('./ImportPreferencesModal'));

export interface PreferencesSheetBodyProps {
  readonly visible: boolean;
  readonly preferences: UserPreferences;
  readonly setPreferences: (prefs: Partial<UserPreferences>) => void;
  readonly navLayout: NavLayout;
  readonly mode: ThemeMode;
  readonly handleThemeModeChange: (newMode: ThemeMode) => void;
  readonly isDark: boolean;
  readonly themeColor: string;
  readonly setThemeColor: (color: string) => void;
  readonly quickChatEnabled: boolean;
  readonly homePathOptions: { value: string; label: string }[];
  readonly autoLockMinutes: number;
  readonly hasPassword: () => boolean;
  readonly clearLockPassword: () => void;
  readonly openLockPasswordModal: (mode: 'set' | 'change') => void;
  readonly resetPreferences: () => void;
}

/**
 * 偏好设置抽屉的正文：搜索框、搜索过滤、导入弹窗输入状态全部收敛在此懒加载边界内，
 * 输入时只重渲染抽屉正文，不触发 AdminLayout 壳层重渲染。
 */
function PreferencesSheetBody(props: PreferencesSheetBodyProps) {
  const { overrides, hasEditablePreferences } = usePreferences();
  const [prefsSearch, setPrefsSearch] = useState('');
  const [importVisible, setImportVisible] = useState(false);

  useEffect(() => {
    if (!props.visible) {
      setPrefsSearch('');
      setImportVisible(false);
    }
  }, [props.visible]);

  // 关键词只补充别名；名称 / 说明 / 选项名由偏好目录按 path 自动参与匹配，避免手写关键词漏词
  const matchesPref = useCallback(
    (keywords: string[], paths?: PreferencePath | readonly PreferencePath[]): boolean =>
      preferenceSearchMatches(keywords, prefsSearch, paths),
    [prefsSearch],
  );

  // 偏好面板分区标题：搜索时隐藏（搜索结果为扁平列表）
  const prefSection = useCallback(
    (label: string): ReactNode => (prefsSearch.trim() ? null : <div className="prefs-section-title">{label}</div>),
    [prefsSearch],
  );

  const handleCopyPreferences = useCallback(() => {
    void copyTextWithToast(JSON.stringify({ overrides }, null, 2), {
      success: '偏好设置已复制到剪贴板',
      error: '复制失败，请重试',
    });
  }, [overrides]);

  const handleExportPreferences = useCallback(() => {
    downloadBlob(
      new Blob([JSON.stringify({ overrides }, null, 2)], { type: 'application/json' }),
      'zenith-preferences.json',
    );
    Toast.success('偏好配置已导出为文件');
  }, [overrides]);

  const base = {
    prefSection,
    matchesPref,
    preferences: props.preferences,
    setPreferences: props.setPreferences,
  };
  return (
    <>
      <KeywordInput placeholder="搜索设置项…" value={prefsSearch} onChange={setPrefsSearch} width="100%" />
      <PrefsLayoutSection {...base} navLayout={props.navLayout} />
      <PrefsAppearanceSection
        {...base}
        mode={props.mode}
        handleThemeModeChange={props.handleThemeModeChange}
        isDark={props.isDark}
        themeColor={props.themeColor}
        setThemeColor={props.setThemeColor}
      />
      <PrefsNavToolbarSection {...base} prefsSearch={prefsSearch} quickChatEnabled={props.quickChatEnabled} />
      <PrefsSidebarSection {...base} navLayout={props.navLayout} />
      <PrefsGeneralSection
        {...base}
        homePathOptions={props.homePathOptions}
        autoLockMinutes={props.autoLockMinutes}
        hasPassword={props.hasPassword}
        clearLockPassword={props.clearLockPassword}
        openLockPasswordModal={props.openLockPasswordModal}
      />
      <PrefsTableSection {...base} />
      <PrefsTabsSection {...base} prefsSearch={prefsSearch} />
      {hasEditablePreferences ? (
        <PrefsActionsSection
          handleCopyPreferences={handleCopyPreferences}
          onOpenImport={() => setImportVisible(true)}
          onExportPreferences={handleExportPreferences}
          resetPreferences={props.resetPreferences}
        />
      ) : null}
      {importVisible ? (
        <Suspense fallback={null}>
          <ImportPreferencesModal visible onClose={() => setImportVisible(false)} />
        </Suspense>
      ) : null}
    </>
  );
}

export default memo(PreferencesSheetBody);
