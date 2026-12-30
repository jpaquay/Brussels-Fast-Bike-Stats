import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

export interface ErrorBoundaryFallbackProps {
  title: string;
  description: string;
  retryLabel: string;
  reloadLabel: string;
  isDark?: boolean;
  headingLevel?: 'h1' | 'h2';
  headingId?: string;
  onRetry: () => void;
  onReload?: () => void;
}

/**
 * Accessible, responsive fallback view rendered when an ErrorBoundary catches
 * a render or lazy-chunk failure. Intentionally hides raw error stacks/messages
 * from the public DOM.
 */
export const ErrorBoundaryFallback: React.FC<ErrorBoundaryFallbackProps> = ({
  title,
  description,
  retryLabel,
  reloadLabel,
  isDark = false,
  headingLevel = 'h2',
  headingId = 'error-boundary-heading',
  onRetry,
  onReload,
}) => {
  const HeadingTag = headingLevel;
  const handleReload = () => {
    if (onReload) {
      onReload();
      return;
    }
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
      window.location.reload();
    }
  };

  return (
    <div
      role="alert"
      aria-live="assertive"
      aria-labelledby={headingId}
      className={`w-full max-w-xl mx-auto my-4 sm:my-8 rounded-3xl border p-4 sm:p-6 md:p-8 text-center transition-colors ${
        isDark
          ? 'bg-slate-900/90 border-rose-500/40 text-slate-100 shadow-xl'
          : 'bg-white border-rose-200 text-slate-900 shadow-sm'
      }`}
    >
      <div
        className={`w-12 h-12 mx-auto mb-4 rounded-2xl flex items-center justify-center border ${
          isDark
            ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
            : 'bg-rose-50 border-rose-200 text-rose-700'
        }`}
      >
        <AlertTriangle size={24} aria-hidden="true" />
      </div>

      <HeadingTag
        id={headingId}
        className="text-lg sm:text-xl font-black tracking-tight break-words"
      >
        {title}
      </HeadingTag>

      <p
        className={`mt-2 text-sm leading-relaxed break-words ${
          isDark ? 'text-slate-300' : 'text-slate-600'
        }`}
      >
        {description}
      </p>

      <div className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
        >
          <RotateCcw size={16} aria-hidden="true" />
          <span>{retryLabel}</span>
        </button>

        <button
          type="button"
          onClick={handleReload}
          className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-bold border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 ${
            isDark
              ? 'bg-white/5 hover:bg-white/10 border-white/20 text-slate-100'
              : 'bg-slate-50 hover:bg-slate-100 border-slate-300 text-slate-800'
          }`}
        >
          <RefreshCw size={16} aria-hidden="true" />
          <span>{reloadLabel}</span>
        </button>
      </div>
    </div>
  );
};

export interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallbackTitle?: string;
  fallbackDescription?: string;
  retryLabel?: string;
  reloadLabel?: string;
  isDark?: boolean;
  headingLevel?: 'h1' | 'h2';
  headingId?: string;
  /** Changing resetKey clears a caught error automatically (e.g. on tab switch). */
  resetKey?: string | number;
  onReset?: () => void;
  onReload?: () => void;
  onError?: (error: Error, info: React.ErrorInfo) => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.props.onError?.(error, info);
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      this.props.resetKey !== undefined &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ hasError: false });
    }
  }

  handleRetry = (): void => {
    this.setState({ hasError: false });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <ErrorBoundaryFallback
          title={this.props.fallbackTitle ?? 'Something went wrong'}
          description={
            this.props.fallbackDescription ??
            'This view could not be displayed right now. You can retry without losing your place, or reload the page.'
          }
          retryLabel={this.props.retryLabel ?? 'Try again'}
          reloadLabel={this.props.reloadLabel ?? 'Reload page'}
          isDark={this.props.isDark}
          headingLevel={this.props.headingLevel}
          headingId={this.props.headingId}
          onRetry={this.handleRetry}
          onReload={this.props.onReload}
        />
      );
    }
    return this.props.children;
  }
}
