import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';

describe('src/components/ErrorBoundary.tsx - ErrorBoundary & ErrorBoundaryFallback', () => {
  it('renders ErrorBoundaryFallback with default props and accessibility attributes', () => {
    const markup = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'Test Error',
        description: 'Something went wrong during test.',
        retryLabel: 'Try Again',
        reloadLabel: 'Reload Page',
        onRetry: () => {},
      })
    );

    assert.ok(markup.includes('role="alert"'));
    assert.ok(markup.includes('aria-live="assertive"'));
    assert.ok(markup.includes('Test Error'));
    assert.ok(markup.includes('Something went wrong during test.'));
    assert.ok(markup.includes('Try Again'));
    assert.ok(markup.includes('Reload Page'));
  });

  it('renders ErrorBoundaryFallback in dark theme mode', () => {
    const markup = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'Dark Error',
        description: 'Dark mode test.',
        retryLabel: 'Retry',
        reloadLabel: 'Reload',
        isDark: true,
        onRetry: () => {},
      })
    );

    assert.ok(markup.includes('bg-slate-900/90'));
  });

  it('renders ErrorBoundary wrapping healthy children successfully', () => {
    const markup = renderToStaticMarkup(
      React.createElement(
        ErrorBoundary,
        null,
        React.createElement('div', { id: 'healthy' }, 'All systems operational')
      )
    );

    assert.ok(markup.includes('All systems operational'));
    assert.ok(markup.includes('id="healthy"'));
  });

  it('ErrorBoundary.getDerivedStateFromError returns hasError: true', () => {
    const state = ErrorBoundary.getDerivedStateFromError();
    assert.deepEqual(state, { hasError: true });
  });

  it('catches render errors in ErrorBoundary and invokes onError callback', () => {
    let caughtError: Error | null = null;
    let caughtInfo: any = null;

    const ThrowingComponent: React.FC = () => {
      throw new Error('Boom');
    };

    const instance = new ErrorBoundary({
      children: React.createElement(ThrowingComponent),
      onError: (err, info) => {
        caughtError = err;
        caughtInfo = info;
      },
    });

    instance.state = { hasError: false };
    const err = new Error('Manual test error');
    instance.componentDidCatch(err, { componentStack: 'at ThrowingComponent' });

    assert.equal(caughtError, err);
    assert.equal(caughtInfo.componentStack, 'at ThrowingComponent');
  });

  it('resets error state on handleRetry and invokes onReset', () => {
    let resetCalled = false;
    const instance = new ErrorBoundary({
      children: React.createElement('div', null, 'child'),
      onReset: () => {
        resetCalled = true;
      },
    });

    instance.state = { hasError: true };
    (instance as any).setState = function (s: any) {
      this.state = { ...this.state, ...s };
    };

    instance.handleRetry();

    assert.equal(instance.state.hasError, false);
    assert.equal(resetCalled, true);
  });

  it('resets error state when resetKey prop changes', () => {
    const instance = new ErrorBoundary({
      children: React.createElement('div', null, 'child'),
      resetKey: 'key-1',
    });

    instance.state = { hasError: true };
    (instance as any).setState = function (s: any) {
      this.state = { ...this.state, ...s };
    };

    instance.componentDidUpdate({
      children: React.createElement('div', null, 'child'),
      resetKey: 'key-2',
    });

    assert.equal(instance.state.hasError, false);
  });
});
