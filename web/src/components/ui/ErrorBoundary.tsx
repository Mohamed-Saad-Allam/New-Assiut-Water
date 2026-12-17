import React from 'react';

interface ErrorBoundaryProps {
  name: string;
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error(`[ErrorBoundary:${this.props.name}]`, error, info.componentStack);
  }

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          dir="rtl"
          className="flex h-full w-full flex-col items-center justify-center bg-[#0B1120] p-6 text-slate-100"
        >
          <div className="studio-card-solid max-w-lg rounded-2xl p-5">
            <div className="mb-2 text-xs font-bold text-rose-400">
              خطأ في العرض — {this.props.name}
            </div>
            <p className="mb-3 text-sm text-slate-300">
              تعذّر عرض مكوّن {this.props.name} دون استبداله ببيانات تجريبية.
            </p>
            <pre
              dir="ltr"
              className="font-mono-num overflow-x-auto rounded-lg border border-slate-700 bg-slate-950 p-3 text-xs text-slate-300"
            >
              {this.state.error?.message ?? 'خطأ غير معروف أثناء العرض'}
            </pre>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, error: null })}
              className="mt-4 cursor-pointer rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-violet-500"
            >
              إعادة المحاولة
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
