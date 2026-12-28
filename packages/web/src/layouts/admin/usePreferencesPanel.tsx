import { useEffect, useState } from 'react';

// 偏好设置抽屉：仅维护开关与滚动容器引用；搜索 / 导入输入状态下沉到抽屉正文与弹窗内部，
// 避免输入时更新 AdminLayout 状态触发整个壳层协调。
export function usePreferencesPanel() {
  const [prefsVisible, setPrefsVisible] = useState(false);
  const [prefsBodyEl, setPrefsBodyEl] = useState<HTMLDivElement | null>(null);

  // 滚动偏好抽屉期间给内容容器标 data-scrolling：
  // 1) 暂停加载动画预览（避免 120Hz 掉到 60Hz 与滚入视口时的帧尖峰）；
  // 2) 跳过 60+ Tooltip/Popover 与 190+ 悬浮监听的命中测试，防止滚轮经过控件时反复重算样式；
  // 鼠标主动移动（非拖拽滚动条）或停止滚动 120ms 后立即恢复，不吞点击。
  useEffect(() => {
    if (!prefsBodyEl) return;
    const scroller = prefsBodyEl.closest<HTMLElement>('.semi-sidesheet-body');
    if (!scroller) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let hasPointer = false;
    let lastX = 0;
    let lastY = 0;
    const clear = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      delete prefsBodyEl.dataset.scrolling;
    };
    const onScroll = () => {
      if (!prefsBodyEl.dataset.scrolling) prefsBodyEl.dataset.scrolling = 'true';
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(clear, 120);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!hasPointer) {
        hasPointer = true;
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }
      if (!prefsBodyEl.dataset.scrolling) {
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }
      // 拖拽滚动条期间按着鼠标键移动，不提前退出静默滚动态
      if (e.buttons !== 0) return;
      if (Math.hypot(e.clientX - lastX, e.clientY - lastY) > 4) {
        lastX = e.clientX;
        lastY = e.clientY;
        clear();
      }
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    scroller.addEventListener('pointermove', onPointerMove, { passive: true });
    return () => {
      clear();
      scroller.removeEventListener('scroll', onScroll);
      scroller.removeEventListener('pointermove', onPointerMove);
    };
  }, [prefsBodyEl]);

  return {
    prefsVisible,
    setPrefsVisible,
    prefsBodyRef: setPrefsBodyEl,
  };
}
