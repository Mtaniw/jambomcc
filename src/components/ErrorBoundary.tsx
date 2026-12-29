import * as React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import {
  isChunkLoadError,
  isReactDispatcherError,
  reloadWithCacheBust,
} from '../lib/chunkRetry';

interface Props {
  children: React.ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null
    };
  }

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error('Uncaught error:', error, errorInfo);
    if (isChunkLoadError(error) || isReactDispatcherError(error)) {
      reloadWithCacheBust(false);
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
    reloadWithCacheBust(true);
  };

  public render() {
    if (this.state.hasError) {
      const isChunkError =
        isChunkLoadError(this.state.error) ||
        isReactDispatcherError(this.state.error);
      const stackPreview = this.state.error?.stack
        ? this.state.error.stack.split('\n').slice(0, 6).join('\n')
        : '';
      return (
        <div className="min-h-screen flex items-center justify-center bg-white p-4">
          <div className="max-w-md w-full glass-surface rounded-2xl border border-primary/20 shadow-xl p-8 text-center">
            <div className="inline-flex items-center justify-center w-16 h-16 bg-primary/10 border border-primary/20 rounded-2xl mb-6">
              <AlertTriangle className="w-8 h-8 text-primary" />
            </div>
            <h1 className="text-2xl font-black text-on-surface mb-2">
              {isChunkError ? 'App Update Available' : 'Something went wrong'}
            </h1>
            <p className="text-on-surface-variant text-sm mb-8">
              {isChunkError
                ? 'A newer version of the app was deployed or a cached module conflicted. Reload to fetch the latest files.'
                : 'An unexpected error occurred. Please reload the application to continue.'}
            </p>
            {this.state.error && (
              <div className="bg-neutral-50 border border-neutral-200 rounded-xl p-4 mb-8 text-left overflow-auto max-h-40 space-y-2">
                <p className="text-xs font-mono font-bold text-on-surface break-all">
                  {this.state.error.toString()}
                </p>
                {stackPreview && (
                  <pre className="text-[10px] font-mono text-on-surface-variant whitespace-pre-wrap break-all leading-relaxed">
                    {stackPreview}
                  </pre>
                )}
              </div>
            )}
            <button
              onClick={this.handleReset}
              className="inline-flex items-center px-6 py-3 text-sm font-bold rounded-xl text-white bg-primary hover:bg-primary-container focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 mr-2" />
              Reload Application
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
