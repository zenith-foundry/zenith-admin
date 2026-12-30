import { lazy, Suspense, useState, type CSSProperties } from 'react';
import { Button, TextArea, withField } from '@douyinfe/semi-ui';
import { Eye, EyeOff } from 'lucide-react';
import './MarkdownEditorField.css';

const MarkdownPreviewPanel = lazy(() => import('@/components/MarkdownPreviewPanel'));

export interface MarkdownEditorFieldProps {
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  /** 编辑区高度（px）；窄屏下输入区与预览区上下堆叠 */
  height?: number;
  disabled?: boolean;
  style?: CSSProperties;
}

/**
 * Markdown 编辑字段：左侧 textarea 输入，右侧复用知识中心文档的 `MarkdownPreviewPanel` 实时预览。
 * 可直接放进 Semi Form（已通过 withField 包装为 FormMarkdownEditor）。
 */
export function MarkdownEditorField({
  value = '',
  onChange,
  placeholder = '使用 Markdown 编写内容...',
  height = 320,
  disabled = false,
  style,
}: Readonly<MarkdownEditorFieldProps>) {
  const [showPreview, setShowPreview] = useState(true);

  return (
    <div className="markdown-editor-field" style={style}>
      <div className="markdown-editor-field__toolbar">
        <span>支持 Markdown 语法（标题、列表、链接、代码块等）</span>
        <Button
          size="small"
          theme="borderless"
          disabled={disabled}
          icon={showPreview ? <EyeOff size={14} /> : <Eye size={14} />}
          onClick={() => setShowPreview((current) => !current)}
        >
          {showPreview ? '隐藏预览' : '显示预览'}
        </Button>
      </div>
      <div className="markdown-editor-field__body" style={{ ['--markdown-editor-height' as string]: `${height}px` }}>
        <TextArea
          className="markdown-editor-field__input"
          value={value}
          onChange={(next) => onChange?.(next)}
          placeholder={placeholder}
          disabled={disabled}
        />
        {showPreview ? (
          <div className="markdown-editor-field__preview">
            <Suspense fallback={<div className="markdown-editor-field__loading">预览加载中…</div>}>
              <MarkdownPreviewPanel content={value || '*预览区：左侧输入 Markdown 后此处实时渲染*'} />
            </Suspense>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Semi Form 字段封装：field / label / rules / extraText 等由 withField 注入 */
export const FormMarkdownEditor = withField(MarkdownEditorField);
