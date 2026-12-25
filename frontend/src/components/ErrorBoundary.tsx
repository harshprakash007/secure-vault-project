import React, { Component, ErrorInfo, ReactNode } from 'react';
import Button from './Button';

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
        <main className="mx-auto max-w-sm px-5 py-16">
          <h1 className="text-3xl font-semibold">Something went wrong</h1>
          <p className="mb-6 mt-2 text-muted">
            The page hit an unexpected error. Your uploaded files are not affected.
          </p>
          <Button onClick={() => window.location.reload()}>Reload the page</Button>
        </main>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
