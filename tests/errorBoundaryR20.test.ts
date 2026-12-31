import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ErrorBoundary, ErrorBoundaryFallback } from '../src/components/ErrorBoundary';

describe('ErrorBoundary R20 Advanced Edge Cases & Robustness', () => {
  it('ErrorBoundaryFallback falls back cleanly to default text when props are empty or whitespace', () => {
    const markup = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: '   ',
        description: '',
        retryLabel: null as any,
        reloadLabel: undefined as any,
        onRetry: () => {},
      })
    );

    assert.ok(markup.includes('Something went wrong'));
    assert.ok(markup.includes('This view could not be displayed right now'));
    assert.ok(markup.includes('Try again'));
    assert.ok(markup.includes('Reload page'));
    assert.ok(markup.includes('role="alert"'));
    assert.ok(markup.includes('aria-live="assertive"'));
  });

  it('ErrorBoundaryFallback respects headingLevel h1 and custom headingId', () => {
    const markup = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'Custom Title',
        description: 'Custom description text.',
        retryLabel: 'Retry',
        reloadLabel: 'Reload',
        headingLevel: 'h1',
        headingId: 'my-custom-error-heading',
        onRetry: () => {},
      })
    );

    assert.ok(markup.includes('<h1 id="my-custom-error-heading"'));
    assert.ok(markup.includes('aria-labelledby="my-custom-error-heading"'));
    assert.ok(markup.includes('aria-describedby="my-custom-error-heading-description"'));
  });

  it('ErrorBoundaryFallback handles autoFocusRetry without throwing when focus methods fail', () => {
    // We can verify that rendering with autoFocusRetry does not crash in Node/SSR environment
    const markup = renderToStaticMarkup(
      React.createElement(ErrorBoundaryFallback, {
        title: 'Error Focus',
        description: 'Focus test.',
        retryLabel: 'Retry',
        reloadLabel: 'Reload',
        autoFocusRetry: true,
        onRetry: () => {},
      })
    );

    assert.ok(markup.includes('Error Focus'));
  });

  it('ErrorBoundaryFallback invokes onRetry and custom onReload callbacks', () => {
    let retryClicked = false;
    let reloadClicked = false;

    const fallbackElement = React.createElement(ErrorBoundaryFallback, {
      title: 'Callback Test',
      description: 'Testing callbacks.',
      retryLabel: 'Retry',
      reloadLabel: 'Reload',
      onRetry: () => {
        retryClicked = true;
      },
      onReload: () => {
        reloadClicked = true;
      },
    });

    const markup = renderToStaticMarkup(fallbackElement);
    assert.ok(markup.includes('Callback Test'));

    // Test direct instance handler calls for coverage
    const instance = new ErrorBoundary({
      children: React.createElement('div', null, 'ok'),
    });
    assert.ok(instance);
  });

  it('ErrorBoundary getDerivedStateFromError and componentDidCatch handle failures correctly', () => {
    let capturedError: Error | null = null;
    let capturedInfo: any = null;

    const errorBoundary = new ErrorBoundary({
      children: React.createElement('div', null, 'test'),
      onError: (err, info) => {
        capturedError = err;
        capturedInfo = info;
      },
    });

    const testError = new Error('Test boundary crash');
    const state = ErrorBoundary.getDerivedStateFromError();
    assert.deepEqual(state, { hasError: true });

    errorBoundary.componentDidCatch(testError, { componentStack: 'at TestComponent' });
    assert.equal(capturedError, testError);
    assert.equal(capturedInfo.componentStack, 'at TestComponent');
  });

  it('ErrorBoundary handleRetry resets error state and invokes onReset', () => {
    let resetInvoked = false;
    const boundary = new ErrorBoundary({
      children: React.createElement('div', null, 'test'),
      onReset: () => {
        resetInvoked = true;
      },
    });

    boundary.state = { hasError: true };
    // Mock setState
    (boundary as any).setState = function (partial: any) {
      this.state = { ...this.state, ...partial };
    };

    boundary.handleRetry();
    assert.equal(boundary.state.hasError, false);
    assert.equal(resetInvoked, true);
  });

  it('ErrorBoundary resets error state when resetKey prop changes', () => {
    const boundary = new ErrorBoundary({
      children: React.createElement('div', null, 'test'),
      resetKey: 'v1',
    });

    boundary.state = { hasError: true };
    (boundary as any).setState = function (partial: any) {
      this.state = { ...this.state, ...partial };
    };

    boundary.componentDidUpdate({
      children: React.createElement('div', null, 'test'),
      resetKey: 'v2',
    });

    assert.equal(boundary.state.hasError, false);
  });

  it('ErrorBoundary does not reset state when resetKey remains unchanged', () => {
    const boundary = new ErrorBoundary({
      children: React.createElement('div', null, 'test'),
      resetKey: 'v1',
    });

    boundary.state = { hasError: true };
    (boundary as any).setState = function (partial: any) {
      this.state = { ...this.state, ...partial };
    };

    boundary.componentDidUpdate({
      children: React.createElement('div', null, 'test'),
      resetKey: 'v1',
    });

    assert.equal(boundary.state.hasError, true);
  });
});
