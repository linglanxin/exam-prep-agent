import { AlertTriangle, RotateCw } from "lucide-react";
import { Component, ErrorInfo, ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: "",
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "界面渲染出现未知异常",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[ErrorBoundary]", error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-canvas p-6">
          <div className="card w-full max-w-md p-8 shadow-lift">
            <div className="mb-4 grid h-10 w-10 place-items-center rounded-full bg-cinnabar-50 text-cinnabar-500">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h1 className="font-serif text-lg font-semibold text-ink-900">出了点小状况</h1>
            <p className="mt-2 text-[13px] leading-relaxed text-ink-600">
              界面加载遇到异常，可按 <kbd className="kbd">Ctrl+Shift+I</kbd> 打开开发者工具查看详细日志。
            </p>
            <pre className="mt-4 max-h-36 overflow-auto rounded-md border border-line bg-sunken p-3 font-mono text-xs text-ink-700">
              {this.state.message}
            </pre>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-primary mt-5 w-full"
            >
              <RotateCw className="h-4 w-4" />
              重新加载页面
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
