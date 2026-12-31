import type { AppBuilderPage, AppBuilderWorkbenchWidget } from '@zenith/shared/app-builder';

export type AppBuilderWorkbench = NonNullable<AppBuilderPage['workbench']>;

function mapWidgets(
  page: AppBuilderPage,
  updater: (widgets: readonly AppBuilderWorkbenchWidget[]) => AppBuilderWorkbenchWidget[],
): AppBuilderWorkbench | undefined {
  return page.workbench ? { widgets: updater(page.workbench.widgets) } : undefined;
}

export function removeWorkbenchModelReference(page: AppBuilderPage, modelKey: string): AppBuilderWorkbench | undefined {
  return mapWidgets(page, (widgets) =>
    widgets.filter((widget) => widget.kind === 'todos' || widget.model !== modelKey),
  );
}

export function renameWorkbenchModelReference(
  page: AppBuilderPage,
  previousKey: string,
  nextKey: string,
): AppBuilderWorkbench | undefined {
  return mapWidgets(page, (widgets) =>
    widgets.map((widget) =>
      widget.kind === 'todos' || widget.model !== previousKey ? widget : { ...widget, model: nextKey },
    ),
  );
}

export function renameWorkbenchFieldReference(
  page: AppBuilderPage,
  modelKey: string,
  previousKey: string,
  nextKey: string,
): AppBuilderWorkbench | undefined {
  return mapWidgets(page, (widgets) =>
    widgets.map((widget) => {
      if (widget.kind === 'todos' || widget.model !== modelKey) return widget;
      if (widget.kind === 'chart') {
        return {
          ...widget,
          ...(widget.field === previousKey ? { field: nextKey } : {}),
          ...(widget.groupBy === previousKey ? { groupBy: nextKey } : {}),
        };
      }
      return widget.field === previousKey ? { ...widget, field: nextKey } : widget;
    }),
  );
}

export function removeWorkbenchFieldReference(
  page: AppBuilderPage,
  modelKey: string,
  removedKey: string,
): AppBuilderWorkbench | undefined {
  return mapWidgets(page, (widgets) =>
    widgets.filter(
      (widget) =>
        widget.kind === 'todos' ||
        widget.model !== modelKey ||
        (widget.field !== removedKey && (widget.kind !== 'chart' || widget.groupBy !== removedKey)),
    ),
  );
}
