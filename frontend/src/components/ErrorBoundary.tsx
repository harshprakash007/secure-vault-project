import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
  }

  public render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center min-h-screen bg-slate-950 p-4">
          <div className="w-full max-w-md p-10 text-center bg-slate-900/60 backdrop-blur-xl border shadow-[0_0_40px_-10px_rgba(239,68,68,0.2)] border-red-900/50 rounded-2xl">
            <AlertTriangle className="mx-auto mb-6 text-red-500" size={56} />
            <h2 className="text-2xl font-bold tracking-tight text-white mb-4 uppercase">
              Something went wrong
            </h2>
            <p className="text-slate-400 font-medium tracking-wide mb-8">
              The application encountered an unexpected error.
            </p>
            <button
              onClick={() => window.location.reload()}
              className="flex items-center justify-center w-full px-4 py-3.5 text-white bg-slate-800 rounded-xl hover:bg-slate-700 transition-all font-bold tracking-widest uppercase gap-2"
            >
              <RefreshCcw size={18} />
              Reload Page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
