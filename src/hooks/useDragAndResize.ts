/**
 * MagiCode | 魔碼法師 — Drag & Resize Hook
 * Pointer-event driven floating window drag and resize logic.
 */
import { useState, useCallback, useEffect, useRef } from 'react';

interface DragState {
  isDragging: boolean;
  isResizing: boolean;
  startX: number;
  startY: number;
  startLeft: number;
  startTop: number;
  startWidth: number;
  startHeight: number;
}

interface UseDragAndResizeOptions {
  minWidth?: number;
  minHeight?: number;
  initialX?: number;
  initialY?: number;
  initialWidth?: number;
  initialHeight?: number;
}

interface DragAndResizeState {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function useDragAndResize(options: UseDragAndResizeOptions = {}) {
  const {
    minWidth = 300,
    minHeight = 250,
    initialX = 40,
    initialY = 40,
    initialWidth = 480,
    initialHeight = 360,
  } = options;

  const [pos, setPos] = useState<DragAndResizeState>({
    x: initialX,
    y: initialY,
    width: initialWidth,
    height: initialHeight,
  });

  const dragRef = useRef<DragState>({
    isDragging: false,
    isResizing: false,
    startX: 0,
    startY: 0,
    startLeft: 0,
    startTop: 0,
    startWidth: 0,
    startHeight: 0,
  });

  // Global pointer move handler
  const handlePointerMove = useCallback(
    (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d.isDragging && !d.isResizing) return;

      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;

      if (d.isDragging) {
        setPos((prev) => ({
          ...prev,
          x: d.startLeft + dx,
          y: d.startTop + dy,
        }));
      }

      if (d.isResizing) {
        setPos((prev) => ({
          ...prev,
          width: Math.max(minWidth, d.startWidth + dx),
          height: Math.max(minHeight, d.startHeight + dy),
        }));
      }
    },
    [minWidth, minHeight]
  );

  const handlePointerUp = useCallback(() => {
    dragRef.current.isDragging = false;
    dragRef.current.isResizing = false;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  }, []);

  useEffect(() => {
    document.addEventListener('pointermove', handlePointerMove);
    document.addEventListener('pointerup', handlePointerUp);
    return () => {
      document.removeEventListener('pointermove', handlePointerMove);
      document.removeEventListener('pointerup', handlePointerUp);
    };
  }, [handlePointerMove, handlePointerUp]);

  const onDragStart = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      const d = dragRef.current;
      d.isDragging = true;
      d.isResizing = false;
      d.startX = e.clientX;
      d.startY = e.clientY;
      d.startLeft = pos.x;
      d.startTop = pos.y;
      document.body.style.cursor = 'grabbing';
      document.body.style.userSelect = 'none';
    },
    [pos.x, pos.y]
  );

  const onResizeStart = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      const d = dragRef.current;
      d.isResizing = true;
      d.isDragging = false;
      d.startX = e.clientX;
      d.startY = e.clientY;
      d.startWidth = pos.width;
      d.startHeight = pos.height;
      document.body.style.cursor = 'nwse-resize';
      document.body.style.userSelect = 'none';
    },
    [pos.width, pos.height]
  );

  return {
    ...pos,
    setPos,
    onDragStart,
    onResizeStart,
  };
}
