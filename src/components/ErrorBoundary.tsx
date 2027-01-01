import React from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';

const DEFAULT_TITLE = 'Something went wrong';
const DEFAULT_DESCRIPTION =
  'This view could not be displayed right now. You can retry without losing your place, or reload the page.';
const DEFAULT_RETRY_LABEL = 'Try again';
const DEFAULT_RELOAD_LABEL = 'Reload page';
const DEFAULT_HEADING_ID = 'error-boundary-heading';

function resolveNonEmptyText(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

export interface ErrorBoundaryFallbackProps {
  title: string;
  description: string;
  retryLabel: string;
  reloadLabel: string;
  isDark?: boolean;
  headingLevel?: 'h1' | 'h2';
  headingId?: string;
  autoFocusRetry?: boolean;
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
  headingId = DEFAULT_HEADING_ID,
  autoFocusRetry = false,
  onRetry,
  onReload,
}) => {
  const HeadingTag = headingLevel === 'h1' ? 'h1' : 'h2';
  const trimmedHeadingId = typeof headingId === 'string' ? headingId.trim() : '';
  const resolvedHeadingId =
    trimmedHeadingId.length > 0 && !/[\s\u0000-\u001F\u007F-\u009F]/.test(trimmedHeadingId)
      ? trimmedHeadingId
      : DEFAULT_HEADING_ID;
  const descriptionId = `${resolvedHeadingId}-description`;
  const resolvedTitle = resolveNonEmptyText(title, DEFAULT_TITLE);
  const resolvedDescription = resolveNonEmptyText(description, DEFAULT_DESCRIPTION);
  const resolvedRetryLabel = resolveNonEmptyText(retryLabel, DEFAULT_RETRY_LABEL);
  const resolvedReloadLabel = resolveNonEmptyText(reloadLabel, DEFAULT_RELOAD_LABEL);

  const retryButtonRef = React.useRef<HTMLButtonElement | null>(null);

  React.useEffect(() => {
    if (!autoFocusRetry) return;
    const btn = retryButtonRef.current;
    if (!btn || btn.isConnected === false || typeof btn.focus !== 'function') return;
    try {
      btn.focus({ preventScroll: true });
    } catch {
      try {
        btn.focus();
      } catch {
        // Focus restoration must never interrupt fallback rendering
      }
    }
  }, [autoFocusRetry]);

  const handleRetry = () => {
    if (typeof onRetry === 'function') {
      onRetry();
    }
  };

  const handleReload = () => {
    if (typeof onReload === 'function') {
      onReload();
      return;
    }
    try {
      if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
        window.location.reload();
      }
    } catch {
      // Restricted environments may block location.reload()
    }
  };

  const ringOffsetClass = isDark
    ? 'focus-visible:ring-offset-slate-900'
    : 'focus-visible:ring-offset-white';

  return (
    <div
      role="alert"
      aria-live="assertive"
      aria-labelledby={resolvedHeadingId}
      aria-describedby={descriptionId}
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
        id={resolvedHeadingId}
        className="text-lg sm:text-xl font-black tracking-tight break-words"
      >
        {resolvedTitle}
      </HeadingTag>

      <p
        id={descriptionId}
        className={`mt-2 text-sm leading-relaxed break-words ${
          isDark ? 'text-slate-300' : 'text-slate-600'
        }`}
      >
        {resolvedDescription}
      </p>

      <div className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
        <button
          ref={retryButtonRef}
          type="button"
          onClick={handleRetry}
          className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 ${ringOffsetClass}`}
        >
          <RotateCcw size={16} aria-hidden="true" />
          <span>{resolvedRetryLabel}</span>
        </button>

        <button
          type="button"
          onClick={handleReload}
          className={`inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-bold border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 ${ringOffsetClass} ${
            isDark
              ? 'bg-white/5 hover:bg-white/10 border-white/20 text-slate-100'
              : 'bg-slate-50 hover:bg-slate-100 border-slate-300 text-slate-800'
          }`}
        >
          <RefreshCw size={16} aria-hidden="true" />
          <span>{resolvedReloadLabel}</span>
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
  private isHandlingError = false;

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    this.isHandlingError = true;
    try {
      if (typeof this.props.onError === 'function') {
        this.props.onError(error, info);
      }
    } catch {
      // Reporting callbacks must never escape the ErrorBoundary
    } finally {
      this.isHandlingError = false;
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.isHandlingError) return;
    const prevKey = prevProps.resetKey;
    const nextKey = this.props.resetKey;
    const keyChanged =
      prevKey !== nextKey &&
      !(
        typeof prevKey === 'number' &&
        typeof nextKey === 'number' &&
        Number.isNaN(prevKey) &&
        Number.isNaN(nextKey)
      );
    if (this.state.hasError && nextKey !== undefined && keyChanged) {
      this.setState({ hasError: false });
    }
  }

  handleRetry = (): void => {
    this.setState({ hasError: false });
    try {
      if (typeof this.props.onReset === 'function') {
        this.props.onReset();
      }
    } catch {
      // Reset callbacks must never trap the user in the fallback screen
    }
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <ErrorBoundaryFallback
          title={this.props.fallbackTitle ?? DEFAULT_TITLE}
          description={this.props.fallbackDescription ?? DEFAULT_DESCRIPTION}
          retryLabel={this.props.retryLabel ?? DEFAULT_RETRY_LABEL}
          reloadLabel={this.props.reloadLabel ?? DEFAULT_RELOAD_LABEL}
          isDark={this.props.isDark}
          headingLevel={this.props.headingLevel}
          headingId={this.props.headingId}
          autoFocusRetry={true}
          onRetry={this.handleRetry}
          onReload={this.props.onReload}
        />
      );
    }
    return this.props.children;
  }
}
