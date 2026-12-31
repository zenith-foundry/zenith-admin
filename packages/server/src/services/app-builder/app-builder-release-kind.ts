import { stableStringify } from '@zenith/shared/core';
import type { AppBuilderDefinition } from '@zenith/shared/app-builder';
import { fieldSignature } from './app-builder-compiler';

export type AppBuilderReleaseKind = 'config' | 'structure';

interface StructureModelLike {
  readonly key: string;
  readonly fields: readonly {
    readonly key: string;
    readonly type: Parameters<typeof fieldSignature>[0]['type'];
    readonly required?: boolean;
    readonly unique?: boolean;
    readonly indexed?: boolean;
    readonly options?: string[];
    readonly targetModel?: string;
  }[];
}

/** 只包含物理表 / 列结构相关信息的稳定指纹；标签、视图、策略、动作、页面、表单与工作台变化不改变它。 */
export function appBuilderStructureFingerprint(models: readonly StructureModelLike[]): string {
  return stableStringify(
    [...models]
      .map((model) => ({
        key: model.key,
        fields: [...model.fields]
          .map((field) => ({ key: field.key, signature: fieldSignature(field) }))
          .sort((left, right) => left.key.localeCompare(right.key)),
      }))
      .sort((left, right) => left.key.localeCompare(right.key)),
  );
}

export function appBuilderReleaseKind(
  definition: AppBuilderDefinition,
  previous: AppBuilderDefinition | undefined,
): AppBuilderReleaseKind {
  if (!previous) return 'structure';
  return appBuilderStructureFingerprint(definition.models) === appBuilderStructureFingerprint(previous.models)
    ? 'config'
    : 'structure';
}

export function appBuilderDraftReleaseKind(
  existingModels: readonly StructureModelLike[],
  target: AppBuilderDefinition,
): AppBuilderReleaseKind {
  if (existingModels.length === 0) return 'structure';
  return appBuilderStructureFingerprint(existingModels) === appBuilderStructureFingerprint(target.models)
    ? 'config'
    : 'structure';
}
