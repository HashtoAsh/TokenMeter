export type ToastKind = 'ok' | 'info' | 'error';

export interface ToastMessage {
  id: number;
  kind: ToastKind;
  text: string;
}

interface ErrorBannerProps {
  message: string | null;
  onDismiss: () => void;
}

export function ErrorBanner({ message, onDismiss }: ErrorBannerProps) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="mx-3 mt-2 flex items-start gap-2 rounded-lg border border-status-error/30 bg-status-error/10 px-2.5 py-1.5 text-[11px] leading-snug text-red-200 animate-fade-in"
    >
      <span className="mt-0.5 shrink-0 text-status-error">!</span>
      <span className="flex-1 min-w-0 break-words select-text">{message}</span>
      <button
        type="button"
        onClick={onDismiss}
        className="shrink-0 rounded px-1 text-red-300/80 hover:bg-status-error/20 hover:text-white transition-colors"
        aria-label="关闭错误提示"
      >
        ×
      </button>
    </div>
  );
}

interface ToastPillProps {
  toast: ToastMessage | null;
}

export function ToastPill({ toast }: ToastPillProps) {
  if (!toast) return null;
  const toneClass =
    toast.kind === 'error'
      ? 'border-status-error/35 bg-[#2a1216]/95 text-red-200'
      : toast.kind === 'ok'
        ? 'border-status-ok/35 bg-[#0e261f]/95 text-emerald-200'
        : 'border-accent/35 bg-[#0e2030]/95 text-sky-200';

  return (
    <div className="pointer-events-none absolute top-11 left-3 right-3 z-40 flex justify-center animate-toast-in">
      <div
        className={`max-w-full rounded-full border px-3 py-1 text-[11px] font-medium shadow-tooltip backdrop-blur-md truncate ${toneClass}`}
      >
        {toast.text}
      </div>
    </div>
  );
}
