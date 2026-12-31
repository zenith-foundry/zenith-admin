import { Empty, Input, Select, Typography } from '@douyinfe/semi-ui';
import { enumValueOf } from '@zenith/shared/core';
import {
  APP_BUILDER_VIEW_SORT_DIRECTIONS,
  type AppBuilderDefinition,
  type AppBuilderModel,
  type AppBuilderView,
  type AppBuilderViewSortDirection,
} from '@zenith/shared/app-builder';
import { SORT_DIRECTION_OPTIONS, createStarterView, withModel } from './definition-utils';
import {
  EditorField,
  EditorModelSection,
  EditorRemoveButton,
  asString,
  asStringArray,
  confirmRemove,
  fieldOptions,
} from './editor-shared';

function ViewRow({
  model,
  view,
  onUpdate,
  onRemove,
}: Readonly<{
  model: AppBuilderModel;
  view: AppBuilderView;
  onUpdate: (updater: (view: AppBuilderView) => AppBuilderView) => void;
  onRemove: () => void;
}>) {
  const options = fieldOptions(model);
  const direction = view.sort?.direction ?? 'asc';
  return (
    <div className="app-builder-edit-row">
      <div className="app-builder-edit-grid app-builder-edit-grid--views">
        <EditorField label="视图键">
          {(labelId) => (
            <Input
              value={view.key}
              placeholder="视图键，如 all"
              aria-labelledby={labelId}
              onChange={(value) => onUpdate((current) => ({ ...current, key: value.trim() }))}
            />
          )}
        </EditorField>
        <EditorField label="视图名称">
          {(labelId) => (
            <Input
              value={view.label}
              placeholder="视图名称"
              aria-labelledby={labelId}
              onChange={(value) => onUpdate((current) => ({ ...current, label: value }))}
            />
          )}
        </EditorField>
        <EditorField label="列表列">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              multiple
              filter
              maxTagCount={3}
              showRestTagsPopover
              placeholder="选择列表列"
              value={view.columns}
              optionList={options}
              onChange={(value) => onUpdate((current) => ({ ...current, columns: asStringArray(value) }))}
            />
          )}
        </EditorField>
        <EditorField label="可筛选字段">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              multiple
              filter
              maxTagCount={3}
              showRestTagsPopover
              placeholder="选择筛选字段"
              value={view.filters}
              optionList={options}
              onChange={(value) => onUpdate((current) => ({ ...current, filters: asStringArray(value) }))}
            />
          )}
        </EditorField>
        <EditorField label="默认排序字段">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              filter
              showClear
              placeholder="不指定"
              value={view.sort?.field}
              optionList={options}
              onChange={(value) => {
                const field = asString(value);
                onUpdate((current) => ({
                  ...current,
                  sort: field ? { field, direction } : undefined,
                }));
              }}
            />
          )}
        </EditorField>
        <EditorField label="排序方向">
          {(labelId) => (
            <Select
              aria-labelledby={labelId}
              value={direction}
              disabled={!view.sort}
              optionList={SORT_DIRECTION_OPTIONS}
              onChange={(value) => {
                const next = enumValueOf(APP_BUILDER_VIEW_SORT_DIRECTIONS, value) as
                  | AppBuilderViewSortDirection
                  | undefined;
                if (!next) return;
                onUpdate((current) => ({
                  ...current,
                  sort: current.sort ? { field: current.sort.field, direction: next } : undefined,
                }));
              }}
            />
          )}
        </EditorField>
      </div>
      <EditorRemoveButton
        label="删除视图"
        onClick={() => confirmRemove('删除视图', `确认删除视图「${view.label || view.key}」？`, onRemove)}
      />
    </div>
  );
}

export function ViewsEditor({
  definition,
  onChange,
}: Readonly<{
  definition: AppBuilderDefinition;
  onChange: (next: AppBuilderDefinition) => void;
}>) {
  return (
    <div className="app-builder-editor">
      {definition.models.length === 0 ? (
        <Empty description="请先在「模型与字段」中添加模型" />
      ) : (
        definition.models.map((model, modelIndex) => (
          <EditorModelSection
            key={modelIndex}
            model={model}
            addLabel="添加视图"
            onAdd={() =>
              onChange(
                withModel(definition, modelIndex, (current) => ({
                  ...current,
                  views: [...current.views, createStarterView(current)],
                })),
              )
            }
          >
            {model.views.length === 0 ? (
              <Typography.Text className="app-builder-editor-empty" type="tertiary">
                该模型还没有视图
              </Typography.Text>
            ) : (
              model.views.map((view, viewIndex) => (
                <ViewRow
                  key={viewIndex}
                  model={model}
                  view={view}
                  onUpdate={(updater) =>
                    onChange(
                      withModel(definition, modelIndex, (current) => ({
                        ...current,
                        views: current.views.map((item, index) => (index === viewIndex ? updater(item) : item)),
                      })),
                    )
                  }
                  onRemove={() =>
                    onChange(
                      withModel(definition, modelIndex, (current) => ({
                        ...current,
                        views: current.views.filter((_, index) => index !== viewIndex),
                      })),
                    )
                  }
                />
              ))
            )}
          </EditorModelSection>
        ))
      )}
    </div>
  );
}
