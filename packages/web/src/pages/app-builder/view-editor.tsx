import { Button, Empty, Input, Select, Typography } from '@douyinfe/semi-ui';
import { Plus, Trash2 } from 'lucide-react';
import { enumValueOf } from '@zenith/shared/core';
import {
  APP_BUILDER_VIEW_SORT_DIRECTIONS,
  type AppBuilderDefinition,
  type AppBuilderModel,
  type AppBuilderView,
  type AppBuilderViewSortDirection,
} from '@zenith/shared/app-builder';
import { SORT_DIRECTION_OPTIONS, createStarterView, withModel } from './definition-utils';
import { asString, asStringArray, confirmRemove, fieldOptions } from './editor-shared';

function ViewCard({
  model,
  view,
  viewIndex,
  onUpdate,
  onRemove,
}: Readonly<{
  model: AppBuilderModel;
  view: AppBuilderView;
  viewIndex: number;
  onUpdate: (updater: (view: AppBuilderView) => AppBuilderView) => void;
  onRemove: () => void;
}>) {
  const options = fieldOptions(model);
  const sortFieldOptions = options.concat([]);
  const direction = view.sort?.direction ?? 'asc';
  return (
    <div className="app-builder-item-card">
      <div className="app-builder-item-card__head">
        <Typography.Text strong>视图 {viewIndex + 1}</Typography.Text>
        <Button
          theme="borderless"
          type="danger"
          size="small"
          icon={<Trash2 size={14} />}
          onClick={() => confirmRemove('删除视图', `确认删除视图「${view.label || view.key}」？`, onRemove)}
        >
          删除视图
        </Button>
      </div>
      <div className="app-builder-row">
        <Input
          value={view.key}
          placeholder="视图键，如 all"
          aria-label="视图键"
          onChange={(value) => onUpdate((current) => ({ ...current, key: value.trim() }))}
        />
        <Input
          value={view.label}
          placeholder="视图名称"
          aria-label="视图名称"
          onChange={(value) => onUpdate((current) => ({ ...current, label: value }))}
        />
      </div>
      <div className="app-builder-row app-builder-row--wide">
        <div>
          <Typography.Text size="small" type="tertiary">
            列表列
          </Typography.Text>
          <Select
            multiple
            filter
            maxTagCount={3}
            showRestTagsPopover
            style={{ width: '100%' }}
            placeholder="选择列表列"
            value={view.columns}
            optionList={options}
            onChange={(value) => onUpdate((current) => ({ ...current, columns: asStringArray(value) }))}
          />
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            可筛选字段
          </Typography.Text>
          <Select
            multiple
            filter
            maxTagCount={3}
            showRestTagsPopover
            style={{ width: '100%' }}
            placeholder="选择筛选字段"
            value={view.filters}
            optionList={options}
            onChange={(value) => onUpdate((current) => ({ ...current, filters: asStringArray(value) }))}
          />
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            默认排序字段
          </Typography.Text>
          <Select
            filter
            showClear
            style={{ width: '100%' }}
            placeholder="不指定"
            value={view.sort?.field}
            optionList={sortFieldOptions}
            onChange={(value) => {
              const field = asString(value);
              onUpdate((current) => ({
                ...current,
                sort: field ? { field, direction } : undefined,
              }));
            }}
          />
        </div>
        <div>
          <Typography.Text size="small" type="tertiary">
            排序方向
          </Typography.Text>
          <Select
            style={{ width: '100%' }}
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
        </div>
      </div>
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
    <div className="app-builder-model-section">
      {definition.models.length === 0 ? (
        <Empty description="请先在「模型与字段」中添加模型" />
      ) : (
        definition.models.map((model, modelIndex) => (
          <div key={modelIndex} className="app-builder-item-card">
            <div className="app-builder-item-card__head">
              <div className="app-builder-item-card__title">
                {model.label || '未命名模型'}{' '}
                <Typography.Text type="tertiary" size="small">
                  ({model.key})
                </Typography.Text>
              </div>
              <Button
                size="small"
                theme="light"
                icon={<Plus size={14} />}
                onClick={() =>
                  onChange(
                    withModel(definition, modelIndex, (current) => ({
                      ...current,
                      views: [...current.views, createStarterView(current)],
                    })),
                  )
                }
              >
                添加视图
              </Button>
            </div>
            {model.views.length === 0 ? (
              <Empty description="该模型还没有视图，添加一个视图配置列表列与筛选" />
            ) : (
              model.views.map((view, viewIndex) => (
                <ViewCard
                  key={viewIndex}
                  model={model}
                  view={view}
                  viewIndex={viewIndex}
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
          </div>
        ))
      )}
    </div>
  );
}
