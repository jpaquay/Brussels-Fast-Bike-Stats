import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  getActiveFocusTrapDepth,
  getFocusableElements,
} from '../src/hooks/useFocusTrap';

import {
  isEditableTarget,
  shouldIgnoreShortcutEvent,
  resolveAppShortcut,
} from '../src/hooks/useKeyboardShortcuts';

import {
  INPUT_SAMPLE_RATE,
  float32ToPcm16,
  mergeTranscriptChunk,
} from '../src/hooks/useLiveVoice';

import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { EcoImpactTicker } from '../src/components/EcoImpactTicker';
import { RideabilityCard } from '../src/components/RideabilityCard';
import { HelpTab } from '../src/components/HelpTab';
import { DocsTab } from '../src/components/DocsTab';
import { ShareSnapshotModal } from '../src/components/ShareSnapshotModal';
import { StationDuelModal } from '../src/components/StationDuelModal';
import { CounterDetails } from '../src/components/CounterDetails';
import { AnalyticsTab } from '../src/components/AnalyticsTab';
import { GracqChatDrawer } from '../src/components/GracqChatDrawer';
import { I18nProvider } from '../src/i18n/useI18n';
import { STATIONS } from '../src/data/stations';

const ROOT_DIR = process.cwd();
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

function createSwHarness() {
  const listeners = new Map<string, (event: unknown) => void>();
  const store = new Map<string, Map<string, Response>>();

  const cachesMock = {
    async open(name: string) {
      let bucket = store.get(name);
      if (!bucket) {
        bucket = new Map<string, Response>();
        store.set(name, bucket);
      }
      return {
        async addAll(urls: string[]) {
          for (const url of urls) {
            bucket.set(`https://fb.netdev.be${url}`, new Response('ok', { status: 200 }));
          }
        },
        async keys() {
          return Array.from(bucket.keys()).map((url) => ({ url }));
        },
        async match(req: string | { url: string }) {
          const hit = bucket.get(typeof req === 'string' ? req : req.url);
          return hit ? hit.clone() : undefined;
        },
        async put(req: string | { url: string }, res: Response) {
          bucket.set(typeof req === 'string' ? req : req.url, res.clone());
        },
        async delete(req: string | { url: string }) {
          return bucket.delete(typeof req === 'string' ? req : req.url);
        },
      };
    },
    async keys() {
      return Array.from(store.keys());
    },
    async delete(name: string) {
      return store.delete(name);
    },
  };

  const sandbox = {
    self: {
      location: { origin: 'https://fb.netdev.be' },
      addEventListener(type: string, handler: (event: unknown) => void) {
        listeners.set(type, handler);
      },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    },
    caches: cachesMock,
    fetch: async () => new Response('network', { status: 200 }),
    Request,
    Response,
    URL,
  };

  vm.createContext(sandbox);
  const swCode = fs.readFileSync(path.join(PUBLIC_DIR, 'sw.js'), 'utf8');
  vm.runInContext(swCode, sandbox);

  return { listeners };
}

describe('[BFBS-HARDEN-R177] Offline tests: hooks, components & sw.js edge cases', () => {
  describe('1. Hooks (useFocusTrap, useKeyboardShortcuts, useLiveVoice)', () => {
    it('useFocusTrap initial depth and getFocusableElements robustness', () => {
      assert.equal(getActiveFocusTrapDepth(), 0);
      assert.doesNotThrow(() => {
        if (typeof document !== 'undefined') {
          const div = document.createElement('div');
          assert.deepEqual(getFocusableElements(div), []);
        }
      });
    });

    it('useKeyboardShortcuts target inspection and event filtering', () => {
      assert.equal(isEditableTarget(null), false);
      assert.equal(isEditableTarget(undefined), false);
      assert.equal(
        isEditableTarget({
          tagName: 'INPUT',
          isContentEditable: false,
          getAttribute: () => 'text',
          parentElement: null,
        } as unknown as EventTarget),
        true,
      );

      assert.equal(shouldIgnoreShortcutEvent(null), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', defaultPrevented: true }), true);
      assert.equal(shouldIgnoreShortcutEvent({ key: '1', ctrlKey: true }), true);

      const action = resolveAppShortcut({ key: '1' });
      assert.deepEqual(action, { type: 'tab', tab: 'dashboard', key: '1' });
    });

    it('useLiveVoice constants and pure helpers', () => {
      assert.equal(INPUT_SAMPLE_RATE, 16000);
      const merged = mergeTranscriptChunk('hello', 'world');
      assert.equal(merged, 'hello world');
      const pcm = float32ToPcm16(new Float32Array([0.0, 1.0]));
      assert.equal(pcm.length, 2);
    });
  });

  describe('2. Components (ErrorBoundary, Tickers, Cards, Modals, Tabs)', () => {
    it('ErrorBoundary renders children normally when no error', () => {
      const html = renderToStaticMarkup(
        React.createElement(ErrorBoundary, null, React.createElement('div', null, 'Healthy Child')),
      );
      assert.ok(html.includes('Healthy Child'));
    });

    it('EcoImpactTicker and RideabilityCard static render without crashing', () => {
      const ecoReport = {
        networkTotalCount: 50000,
        totalKmCycled: 12345,
        totalCo2AvoidedKg: 2110,
        totalCarCommutesAvoided: 500,
        activeCorridorsCount: 6,
        corridors: [],
        topMovers: [],
      };

      const tickerHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(EcoImpactTicker, {
            report: ecoReport as any,
            hasLiveData: true,
            isLoading: false,
            isDark: true,
          }),
        ),
      );
      assert.ok(tickerHtml.length > 0);

      const weatherMock = {
        city: 'Brussels, Belgium',
        current: {
          temp: 18,
          condition: 'partly-cloudy',
          windSpeed: 12,
          precipitation: 0,
          humidity: 60,
          uvIndex: 3,
          visibility: 10,
          code: 1,
        },
        rideabilityScore: 85,
        rideabilityVerdict: 'Great conditions for cycling',
        bestRideWindow: { start: '14:00', end: '16:00', score: 90 },
        hourly: [],
        gearTips: ['Windbreaker recommended'],
      };

      const cardHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(RideabilityCard, {
            weather: weatherMock as any,
            isLoading: false,
            onRefresh: () => {},
            isDark: true,
          }),
        ),
      );
      assert.ok(cardHtml.length > 0);
    });

    it('HelpTab, DocsTab, and AnalyticsTab static render cleanly', () => {
      const helpHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(HelpTab, { isDark: false, cardBgClass: 'bg-white' }),
        ),
      );
      assert.ok(helpHtml.length > 0);

      const docsHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(DocsTab, { isDark: false, cardBgClass: 'bg-white' }),
        ),
      );
      assert.ok(docsHtml.length > 0);

      const analyticsHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(AnalyticsTab, { isDark: false, cardBgClass: 'bg-white' }),
        ),
      );
      assert.ok(analyticsHtml.length > 0);
    });

    it('Modals and Drawers (ShareSnapshotModal, StationDuelModal, CounterDetails, GracqChatDrawer)', () => {
      const shareHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(ShareSnapshotModal, {
            isOpen: false,
            onClose: () => {},
            isDark: false,
            ytdTotal: 1000,
            todayTotal: 50,
            hourTotal: 5,
            weather: null,
            corridorReport: {} as any,
            selectedStationId: STATIONS[0]?.id ?? 'CAT17',
          }),
        ),
      );
      assert.equal(shareHtml, '');

      const counterHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(CounterDetails, {
            counterId: STATIONS[0]?.id ?? 'CAT17',
            onClose: () => {},
            isDark: false,
          }),
        ),
      );
      assert.ok(counterHtml.length > 0);

      const chatHtml = renderToStaticMarkup(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(GracqChatDrawer, {
            isOpen: false,
            onClose: () => {},
            isDark: false,
          }),
        ),
      );
      assert.equal(chatHtml, '');
    });
  });

  describe('3. public/sw.js lifecycle and edge cases', () => {
    it('initializes listeners and handles install/activate events', async () => {
      const sw = createSwHarness();
      assert.ok(sw.listeners.has('install'));
      assert.ok(sw.listeners.has('activate'));
      assert.ok(sw.listeners.has('fetch'));

      let installWaitPromise: Promise<unknown> | undefined;
      const installEvent = {
        waitUntil(p: Promise<unknown>) {
          installWaitPromise = p;
        },
      };
      const installListener = sw.listeners.get('install');
      assert.ok(installListener);
      installListener(installEvent);
      if (installWaitPromise) await installWaitPromise;

      let activateWaitPromise: Promise<unknown> | undefined;
      const activateEvent = {
        waitUntil(p: Promise<unknown>) {
          activateWaitPromise = p;
        },
      };
      const activateListener = sw.listeners.get('activate');
      assert.ok(activateListener);
      activateListener(activateEvent);
      if (activateWaitPromise) await activateWaitPromise;

      assert.ok(true);
    });
  });
});
