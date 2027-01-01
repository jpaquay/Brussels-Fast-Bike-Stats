import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { I18nProvider } from './i18n/useI18n.tsx';
import './index.css';

const rootEl = typeof document !== 'undefined' ? document.getElementById('root') : null;
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <I18nProvider>
        <ErrorBoundary headingLevel="h1" headingId="app-error-boundary-heading">
          <App />
        </ErrorBoundary>
      </I18nProvider>
    </StrictMode>,
  );
} else if (typeof console !== 'undefined') {
  console.error('Root mount element "#root" not found; application did not mount.');
}

// Production Service Worker registration (offline-resilient static & GET /api/* caching)
if (import.meta.env.PROD && typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
      console.warn('Service Worker registration failed:', err);
    });
  });
}
