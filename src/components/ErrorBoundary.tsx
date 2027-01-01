import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export default class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught:', error, errorInfo);
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen w-full items-center justify-center glass-panel text-ink-primary rounded-xl p-4">
          <div className="max-w-xs text-center space-y-3">
            <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-full border border-status-error/30 bg-status-error/10 text-status-error text-sm font-semibold">
              !
            </div>
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-ink-primary">界面渲染出错</h2>
              <p className="text-[11px] leading-relaxed text-ink-secondary break-words select-text">
                {this.state.error?.message || '发生了未知错误'}
              </p>
            </div>
            <button
              type="button"
              onClick={this.handleReload}
              className="rounded-lg border border-accent/40 bg-accent/15 px-3 py-1.5 text-xs font-medium text-accent hover:bg-accent/25 transition-colors"
            >
              重新加载
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
