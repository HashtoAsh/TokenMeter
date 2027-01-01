// Thin wrapper over Tauri 2 window APIs.
// Pure geometry math stays in windowGeometry.ts.
import {
  currentMonitor,
  getCurrentWindow,
  LogicalPosition,
  LogicalSize,
  type Window as TauriWindow,
} from '@tauri-apps/api/window';
import { SLIDE_DURATION } from '../layout';
import { clampRect, sameRect, slideSteps, type Rect, type WorkArea } from './windowGeometry';

/** Read current window rect in logical pixels, or null if unavailable. */
export async function readRect(win: TauriWindow = getCurrentWindow()): Promise<Rect | null> {
  const [scale, pos, size] = await Promise.all([
    win.scaleFactor().catch(() => 1),
    win.outerPosition().catch(() => null),
    win.innerSize().catch(() => null),
  ]);
  if (!pos || !size) return null;
  const s = scale || 1;
  return {
    x: pos.x / s,
    y: pos.y / s,
    width: size.width / s,
    height: size.height / s,
  };
}

/** Apply size and position together to avoid two-stage jump/resize flicker. */
export async function applyRect(win: TauriWindow, rect: Rect): Promise<void> {
  const width = Math.round(rect.width);
  const height = Math.round(rect.height);
  const x = Math.round(rect.x);
  const y = Math.round(rect.y);
  await Promise.all([
    win.setSize(new LogicalSize(width, height)).catch(() => {}),
    win.setPosition(new LogicalPosition(x, y)).catch(() => {}),
  ]);
}

/** Animate window rect from `from` to `to`, snapping exactly on the final frame. */
export async function animateToRect(
  win: TauriWindow,
  from: Rect,
  to: Rect,
  isCancelled: () => boolean = () => false,
  duration: number = SLIDE_DURATION,
): Promise<Rect> {
  if (duration <= 0 || sameRect(from, to)) {
    await applyRect(win, to);
    return to;
  }
  const steps = Math.max(1, Math.round(duration / 16));
  for (const rect of slideSteps(from, to, steps)) {
    if (isCancelled()) return to;
    await applyRect(win, rect);
  }
  if (!isCancelled()) await applyRect(win, to);
  return to;
}

/** Current monitor work area (logical px, taskbar excluded). */
export async function getWorkArea(win: TauriWindow = getCurrentWindow()): Promise<WorkArea> {
  const [scale, mon] = await Promise.all([
    win.scaleFactor().catch(() => 1),
    currentMonitor().catch(() => null),
  ]);
  const s = scale || 1;
  const sc = window.screen as Screen & { availLeft?: number; availTop?: number };
  const availWidth = sc.availWidth || sc.width;
  const availHeight = sc.availHeight || sc.height;
  const availLeft = typeof sc.availLeft === 'number' ? sc.availLeft : 0;
  const availTop = typeof sc.availTop === 'number' ? sc.availTop : 0;

  if (!mon) {
    return { x: availLeft, y: availTop, width: availWidth, height: availHeight, scale: s };
  }

  const monRect: Rect = {
    x: mon.position.x / s,
    y: mon.position.y / s,
    width: mon.size.width / s,
    height: mon.size.height / s,
  };

  const insetLeft = Math.max(0, availLeft - monRect.x);
  const insetTop = Math.max(0, availTop - monRect.y);
  const insetRight = Math.max(0, monRect.x + monRect.width - (availLeft + availWidth));
  const insetBottom = Math.max(0, monRect.y + monRect.height - (availTop + availHeight));

  return {
    x: monRect.x + insetLeft,
    y: monRect.y + insetTop,
    width: Math.max(120, monRect.width - insetLeft - insetRight),
    height: Math.max(120, monRect.height - insetTop - insetBottom),
    scale: s,
  };
}

/** Clamp a rect inside the current monitor's work area. */
export async function clampIntoWorkArea(win: TauriWindow, rect: Rect): Promise<Rect> {
  const area = await getWorkArea(win);
  const target = clampRect(rect, area);
  if (!sameRect(target, rect)) await applyRect(win, target);
  return target;
}
