import { memo, Suspense, useState, useSyncExternalStore, type RefObject } from 'react';
import { Button, Space, Typography } from '@douyinfe/semi-ui';
import type { CmsContent, CmsDocumentAnchor } from '@zenith/shared/cms';
import { captureCmsBodyAnchor } from './cms-body-anchors';
import { editorLoadingFallback, RichTextEditor } from './content-edit-helpers';

export function createCmsBodyDraft() {
  let html = '';
  const listeners = new Set<() => void>();
  return {
    get: () => html,
    set: (next: string) => {
      if (html === next) return;
      html = next;
      listeners.forEach((listener) => listener());
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

interface CmsBodyEditorProps {
  draft: ReturnType<typeof createCmsBodyDraft>;
  blockRef: RefObject<HTMLDivElement | null>;
  document: CmsContent['bodyDocument'] | undefined;
  saved: boolean;
  readOnly: boolean;
  height: number;
  article: boolean;
  uploadServer?: string;
  onEdit: () => void;
  onAnnotate: (anchor: CmsDocumentAnchor) => void;
}

export const CmsBodyEditor = memo(function CmsBodyEditor({
  draft,
  blockRef,
  document,
  saved,
  readOnly,
  height,
  article,
  uploadServer,
  onEdit,
  onAnnotate,
}: Readonly<CmsBodyEditorProps>) {
  const body = useSyncExternalStore(draft.subscribe, draft.get, draft.get);
  const [selection, setSelection] = useState<CmsDocumentAnchor | null>(null);
  return (
    <div
      ref={blockRef}
      data-cms-field="body"
      onMouseUp={() => {
        const anchor = blockRef.current && captureCmsBodyAnchor(blockRef.current, document);
        if (anchor) setSelection(anchor);
      }}
    >
      {selection && (
        <Space style={{ marginBottom: 8 }}>
          <Typography.Text type="tertiary">已选中段落文字</Typography.Text>
          <Button size="small" disabled={!saved} onClick={() => onAnnotate(selection)}>
            批注所选文字
          </Button>
        </Space>
      )}
      <Suspense fallback={editorLoadingFallback(height)}>
        <RichTextEditor
          value={body}
          onChange={(next) => {
            draft.set(next);
            setSelection(null);
            onEdit();
          }}
          readOnly={readOnly}
          height={height}
          enablePageBreak={article}
          placeholder={article ? '请输入正文内容...' : '图文说明（可选）'}
          uploadServer={uploadServer}
        />
      </Suspense>
    </div>
  );
});
