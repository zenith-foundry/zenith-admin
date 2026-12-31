import { Button, Empty, Input, Select, Typography } from '@douyinfe/semi-ui';
import { Plus } from 'lucide-react';
import type { AppBuilderDefinition, AppBuilderNavigation } from '@zenith/shared/app-builder';
import { createStarterNavigation } from './definition-utils';
import {
  EditorField,
  EditorRemoveButton,
  asStringArray,
  confirmRemove,
  useAppBuilderRoleOptions,
} from './editor-shared';

function pageOptionList(definition: AppBuilderDefinition) {
  return definition.pages.map((page) => ({
    value: page.key,
    label: `${page.label || page.key}（${page.key}）`,
  }));
}

export function NavigationEditor({
  definition,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  onChange: (next: AppBuilderDefinition) => void;
}>) {
  const roles = useAppBuilderRoleOptions(definition);
  const pageOptions = pageOptionList(definition);

  const updateNavigation = (navigation: AppBuilderNavigation[]) => onChange({ ...definition, navigation });
  const updateHome = (updater: (home: AppBuilderDefinition['home']) => AppBuilderDefinition['home']) =>
    onChange({ ...definition, home: updater(definition.home) });

  const addNavigation = () => {
    const item = createStarterNavigation(definition);
    if (!item.pageKey) return;
    updateNavigation([...definition.navigation, item]);
  };

  const addRoleEntry = () => {
    const used = new Set(definition.home.roleEntries.map((entry) => entry.role));
    const role = roles.find((option) => !used.has(option.value))?.value;
    if (!role) return;
    const pageKey = definition.pages.some((page) => page.key === definition.home.defaultPageKey)
      ? definition.home.defaultPageKey
      : (definition.pages[0]?.key ?? '');
    updateHome((home) => ({
      ...home,
      roleEntries: [...home.roleEntries, { role, pageKey }],
    }));
  };

  return (
    <div className="app-builder-editor">
      <section className="zx-panel app-builder-editor-section">
        <div className="app-builder-section-head">
          <h3 className="app-builder-section-title">应用菜单</h3>
          <Button
            size="small"
            theme="light"
            icon={<Plus size={14} />}
            disabled={definition.pages.length === 0}
            onClick={addNavigation}
          >
            添加菜单
          </Button>
        </div>
        <Typography.Text type="tertiary" size="small">
          菜单可留空；每个菜单指向一个稳定页面标识，并可按角色限制可见范围。
        </Typography.Text>
        {definition.navigation.length === 0 ? (
          <Typography.Text className="app-builder-editor-empty" type="tertiary">
            尚未配置菜单，运行时仍可通过首页与页面深链访问
          </Typography.Text>
        ) : (
          definition.navigation.map((item, index) => (
            <div key={index} className="app-builder-edit-row">
              <div className="app-builder-edit-grid app-builder-edit-grid--navigation">
                <EditorField label="菜单标识">
                  {(labelId) => (
                    <Input
                      aria-labelledby={labelId}
                      value={item.key}
                      placeholder="如 nav_devices"
                      onChange={(key) =>
                        updateNavigation(
                          definition.navigation.map((current, itemIndex) =>
                            itemIndex === index ? { ...current, key: key.trim() } : current,
                          ),
                        )
                      }
                    />
                  )}
                </EditorField>
                <EditorField label="菜单名称">
                  {(labelId) => (
                    <Input
                      aria-labelledby={labelId}
                      value={item.label}
                      placeholder="如 设备台账"
                      onChange={(label) =>
                        updateNavigation(
                          definition.navigation.map((current, itemIndex) =>
                            itemIndex === index ? { ...current, label } : current,
                          ),
                        )
                      }
                    />
                  )}
                </EditorField>
                <EditorField label="目标页面">
                  {(labelId) => (
                    <Select
                      aria-labelledby={labelId}
                      value={item.pageKey || undefined}
                      placeholder="选择页面"
                      optionList={pageOptions}
                      onChange={(pageKey) =>
                        updateNavigation(
                          definition.navigation.map((current, itemIndex) =>
                            itemIndex === index
                              ? { ...current, pageKey: typeof pageKey === 'string' ? pageKey : current.pageKey }
                              : current,
                          ),
                        )
                      }
                    />
                  )}
                </EditorField>
                <EditorField label="可见角色">
                  {(labelId) => (
                    <Select
                      aria-labelledby={labelId}
                      multiple
                      filter
                      showClear
                      maxTagCount={3}
                      showRestTagsPopover
                      placeholder="留空表示所有角色"
                      value={item.roles ?? []}
                      optionList={roles}
                      onChange={(value) => {
                        const next = asStringArray(value);
                        updateNavigation(
                          definition.navigation.map((current, itemIndex) =>
                            itemIndex === index ? { ...current, roles: next.length ? next : undefined } : current,
                          ),
                        );
                      }}
                    />
                  )}
                </EditorField>
              </div>
              <EditorRemoveButton
                label="删除菜单"
                onClick={() =>
                  confirmRemove('删除菜单', `删除菜单「${item.label || item.key}」？`, () => {
                    updateNavigation(definition.navigation.filter((_, itemIndex) => itemIndex !== index));
                  })
                }
              />
            </div>
          ))
        )}
      </section>

      <section className="zx-panel app-builder-editor-section">
        <div className="app-builder-section-head">
          <h3 className="app-builder-section-title">首页与角色入口</h3>
        </div>
        {definition.pages.length === 0 ? (
          <Empty description="请先在「页面与菜单」中配置页面" />
        ) : (
          <>
            <EditorField label="默认首页">
              {(labelId) => (
                <Select
                  aria-labelledby={labelId}
                  value={
                    definition.pages.some((page) => page.key === definition.home.defaultPageKey)
                      ? definition.home.defaultPageKey
                      : undefined
                  }
                  placeholder="选择默认首页"
                  optionList={pageOptions}
                  onChange={(pageKey) => {
                    if (typeof pageKey !== 'string') return;
                    updateHome((home) => ({ ...home, defaultPageKey: pageKey }));
                  }}
                />
              )}
            </EditorField>
            <div className="app-builder-section-head">
              <h4 className="app-builder-section-title">角色专属入口</h4>
              <Button
                size="small"
                theme="light"
                icon={<Plus size={14} />}
                disabled={roles.length === 0}
                onClick={addRoleEntry}
              >
                添加角色入口
              </Button>
            </div>
            {definition.home.roleEntries.length === 0 ? (
              <Typography.Text className="app-builder-editor-empty" type="tertiary">
                未配置角色专属入口时，所有可访问用户进入默认首页
              </Typography.Text>
            ) : (
              definition.home.roleEntries.map((entry, index) => (
                <div key={index} className="app-builder-edit-row">
                  <div className="app-builder-edit-grid app-builder-edit-grid--navigation">
                    <EditorField label="角色">
                      {(labelId) => (
                        <Select
                          aria-labelledby={labelId}
                          value={entry.role || undefined}
                          placeholder="选择角色"
                          optionList={roles}
                          onChange={(role) => {
                            if (typeof role !== 'string') return;
                            updateHome((home) => ({
                              ...home,
                              roleEntries: home.roleEntries.map((current, entryIndex) =>
                                entryIndex === index ? { ...current, role } : current,
                              ),
                            }));
                          }}
                        />
                      )}
                    </EditorField>
                    <EditorField label="进入页面">
                      {(labelId) => (
                        <Select
                          aria-labelledby={labelId}
                          value={entry.pageKey || undefined}
                          placeholder="选择页面"
                          optionList={pageOptions}
                          onChange={(pageKey) => {
                            if (typeof pageKey !== 'string') return;
                            updateHome((home) => ({
                              ...home,
                              roleEntries: home.roleEntries.map((current, entryIndex) =>
                                entryIndex === index ? { ...current, pageKey } : current,
                              ),
                            }));
                          }}
                        />
                      )}
                    </EditorField>
                  </div>
                  <EditorRemoveButton
                    label="删除角色入口"
                    onClick={() =>
                      updateHome((home) => ({
                        ...home,
                        roleEntries: home.roleEntries.filter((_, entryIndex) => entryIndex !== index),
                      }))
                    }
                  />
                </div>
              ))
            )}
          </>
        )}
      </section>
    </div>
  );
}
