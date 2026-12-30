import { memo, useEffect, useRef, useState } from 'react';
import { Folder, Lock, Star } from 'lucide-react';
import { formatBytes } from '@zenith/shared/core';
import type { DriveNode } from '@zenith/shared/drive';
import { getFileTypeIcon } from '@/utils/file-utils';
import { request } from '@/utils/request';
import { FileGridCardShell } from '@/components/file-views';

interface DriveNodeCardProps {
  readonly node: DriveNode;
  readonly selected: boolean;
  readonly onSelect: (id: number, checked: boolean) => void;
  readonly onOpen: (node: DriveNode) => void;
  readonly onContextMenu: (node: DriveNode, point: { x: number; y: number }) => void;
}

/** 卡片滚入视口（含预加载边距）后才置为可见；离屏卡片不拉缩略图 */
function useInViewOnce(enabled: boolean) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled || visible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '240px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled, visible]);
  return { ref, visible };
}

/** 缩略图需要鉴权获取后转成 object URL 展示；仅可见时拉取 */
function useThumbnail(url: string | null, enabled: boolean) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!url || !enabled) {
      setSrc(null);
      return;
    }
    let objectUrl: string | null = null;
    let cancelled = false;
    void request.getBlob(url).then((blob) => {
      if (cancelled || !blob) return;
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [enabled, url]);
  return src;
}

export const DriveNodeCard = memo(function DriveNodeCard({
  node,
  selected,
  onSelect,
  onOpen,
  onContextMenu,
}: DriveNodeCardProps) {
  const isFolder = node.type === 'folder';
  // 仅文件卡片需要缩略图可见性门控；包裹层宽度与卡片一致（grid 子项即包裹层）
  const { ref: cardRef, visible } = useInViewOnce(!isFolder && !!node.thumbnailUrl);
  const thumb = useThumbnail(isFolder ? null : node.thumbnailUrl, visible);
  return (
    <div ref={cardRef} style={{ width: '100%', maxWidth: 104 }}>
      <FileGridCardShell
        selected={selected}
        title={node.name}
        ariaLabel={isFolder ? `打开文件夹 ${node.name}` : `打开 ${node.name}`}
        meta={isFolder ? '文件夹' : formatBytes(node.size)}
        onActivate={(e) => {
          if (e.ctrlKey || e.metaKey || e.shiftKey) {
            onSelect(node.id, !selected);
            return;
          }
          onOpen(node);
        }}
        onDoubleClick={() => onOpen(node)}
        onContextMenu={(e) => {
          e.preventDefault();
          onContextMenu(node, { x: e.clientX, y: e.clientY });
        }}
        selection={{
          checked: selected,
          onChange: (checked) => onSelect(node.id, checked),
          ariaLabel: `选择 ${node.name}`,
        }}
        media={
          isFolder ? (
            <Folder size={34} className="drive-card__folder-icon" />
          ) : thumb ? (
            <img src={thumb} alt="" loading="lazy" className="drive-card__thumb" />
          ) : (
            <span className="drive-card__icon">{getFileTypeIcon(node.mimeType, 34, node.name)}</span>
          )
        }
        extraBadges={
          !isFolder && (node.isStarred || node.lockedBy) ? (
            <>
              {node.isStarred && (
                <Star size={11} fill="currentColor" className="drive-card__badge drive-card__badge--star" />
              )}
              {node.lockedBy && <Lock size={11} className="drive-card__badge drive-card__badge--lock" />}
            </>
          ) : null
        }
      />
    </div>
  );
});
