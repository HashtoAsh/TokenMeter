import { useCallback } from 'react';
import { getCurrentWindow, type Window as TauriWindow } from '@tauri-apps/api/window';
import type { UnlistenFn } from '@tauri-apps/api/event';
import { DRAG_SETTLE_MS, SNAP_MARGIN } from '../layout';
import {
  clampRect,
  nearestSideWithin,
  sameRect,
  sideByCenter,
  type Rect,
  type WorkArea,
} from '../lib/windowGeometry';
import { applyRect, getWorkArea, readRect } from '../lib/windowTauri';
import { useStore } from '../stores/useStore';

const RELEASE_DEBOUNCE_MS = 150;

/**
 * Native window dragging + edge snapping via Tauri 2 `onMoved` event + debounce.
 *
 * Replaces the legacy 400ms position polling watchdog:
 * - Once pointer movement passes `threshold`, subscribe to `onMoved` and start
 *   native OS dragging (`startDragging()`).
 * - Each `onMoved` event resets a debounce timer; when movement stops for
 *   `DRAG_SETTLE_MS` (or `RELEASE_DEBOUNCE_MS` after a real pointerup), settle
 *   the window position against the nearest work-area edge.
 */
export function useWindowDrag(threshold = 5) {
  return useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, textarea, select, [data-no-drag]')) return;

    const el = e.currentTarget as HTMLElement;
    const app = getCurrentWindow();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    let armed = false;
    let pointerReleased = false;
    let done = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let unlistenMoved: UnlistenFn | null = null;

    const clearTimers = () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const cleanupListener = () => {
      if (unlistenMoved) {
        unlistenMoved();
        unlistenMoved = null;
      }
    };

    const finish = async () => {
      if (done) return;
      done = true;
      clearTimers();
      cleanupListener();
      useStore.getState().setDragging(false);
      const rect = await readRect(app).catch(() => null);
      if (rect) await settleAfterDrag(app, rect);
    };

    const scheduleSettle = () => {
      if (done) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      const delay = pointerReleased ? RELEASE_DEBOUNCE_MS : DRAG_SETTLE_MS;
      debounceTimer = setTimeout(() => {
        void finish();
      }, delay);
    };

    const move = (ev: PointerEvent) => {
      if (armed) return;
      if (Math.hypot(ev.clientX - startClientX, ev.clientY - startClientY) > threshold) {
        armed = true;
        ev.preventDefault();
        useStore.getState().setDragging(true);

        (async () => {
          const unlisten = await app
            .onMoved(() => {
              scheduleSettle();
            })
            .catch(() => null);

          if (done) {
            unlisten?.();
            return;
          }
          unlistenMoved = unlisten;

          try {
            await app.startDragging();
            scheduleSettle();
          } catch {
            done = true;
            clearTimers();
            cleanupListener();
            useStore.getState().setDragging(false);
          }
        })();
      }
    };

    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      if (!armed) return;
      pointerReleased = true;
      scheduleSettle();
      fallbackTimer = setTimeout(() => {
        if (!done) void finish();
      }, DRAG_SETTLE_MS + RELEASE_DEBOUNCE_MS);
    };

    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }, [threshold]);
}

/** Snap to left/right edge if within `SNAP_MARGIN`, otherwise clamp in place. */
async function settleAfterDrag(app: TauriWindow, rect: Rect) {
  const store = useStore.getState();
  const area = await getWorkArea(app).catch(() => null);
  if (!area) return;

  const side = nearestSideWithin(rect, area, SNAP_MARGIN);
  if (side) {
    store.setDockSide(side);
    store.setEdgeState('docked');
    setTimeout(() => {
      void recheckSnap(app, area);
    }, DRAG_SETTLE_MS + 120);
    return;
  }

  store.setDockSide(sideByCenter(rect, area));
  const clamped = clampRect(rect, area);
  if (!sameRect(clamped, rect)) await applyRect(app, clamped);
  if (store.edgeState === 'docked') store.setEdgeState('hovering');
}

/** Single-shot post-settle snap check in case the OS finished moving slightly late. */
async function recheckSnap(app: TauriWindow, area: WorkArea) {
  const store = useStore.getState();
  const now = await readRect(app).catch(() => null);
  if (!now) return;
  const side = nearestSideWithin(now, area, SNAP_MARGIN);
  if (!side) return;
  store.setDockSide(side);
  if (store.edgeState !== 'docked') {
    store.setEdgeState('docked');
    return;
  }
  const targetX = side === 'right' ? area.x + area.width - now.width : area.x;
  if (Math.abs(now.x - targetX) > 1) await applyRect(app, { ...now, x: targetX });
}
