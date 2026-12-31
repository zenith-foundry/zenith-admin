import { useEffect } from 'react';
import { attemptChunkReload, isChunkLoadError } from '@/lib/chunk-reload';

export function RouteErrorFallback({ error, reset }: Readonly<{ error: unknown; reset: () => void }>) {
  const chunkError = isChunkLoadError(error);
  const message = chunkError
    ? '可能是网络不稳定，或系统刚刚发布了新版本，请重新加载获取最新页面。'
    : error instanceof Error
      ? error.message
      : typeof error === 'string' && error
        ? error
        : '当前路由遇到意外错误，请重试。';

  useEffect(() => {
    if (chunkError) attemptChunkReload(error);
  }, [chunkError, error]);

  return (
    <div style={{ minHeight: '60vh', display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center' }}>
      <div>
        <h3 style={{ margin: '0 0 8px', fontSize: 18 }}>{chunkError ? '页面资源加载失败' : '页面加载出错'}</h3>
        <p style={{ margin: '0 0 16px', color: 'var(--semi-color-text-2)' }}>{message}</p>
        <button
          type="button"
          onClick={chunkError ? () => globalThis.location.reload() : reset}
          style={{
            border: 'none',
            borderRadius: 'var(--semi-border-radius-medium)',
            padding: '8px 16px',
            cursor: 'pointer',
            background: 'var(--semi-color-primary)',
            color: '#fff',
          }}
        >
          {chunkError ? '重新加载' : '重试'}
        </button>
      </div>
    </div>
  );
}

export function RouteNotFoundFallback() {
  const homeHref = import.meta.env.BASE_URL || '/';
  return (
    <div style={{ minHeight: '60vh', display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center' }}>
      <div>
        <h3 style={{ margin: '0 0 8px', fontSize: 18 }}>页面不存在</h3>
        <p style={{ margin: '0 0 16px', color: 'var(--semi-color-text-2)' }}>您访问的页面不存在或已被移除。</p>
        <a href={homeHref} style={{ color: 'var(--semi-color-primary)' }}>
          返回首页
        </a>
      </div>
    </div>
  );
}
