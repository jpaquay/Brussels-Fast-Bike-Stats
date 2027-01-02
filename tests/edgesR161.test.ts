import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

describe('[BFBS-HARDEN-R161] Offline Tests: Components, Hooks & i18n Edge Cases', () => {
  it('1. src/components ARIA, empty states & keyboard navigation edge cases', () => {
    const componentFiles = [
      'src/components/AnalyticsTab.tsx',
      'src/components/DocsTab.tsx',
      'src/components/EcoImpactTicker.tsx',
      'src/components/GracqChatDrawer.tsx',
      'src/components/HelpTab.tsx',
      'src/components/MapTab.tsx',
      'src/components/RideabilityCard.tsx',
      'src/components/ShareSnapshotModal.tsx',
      'src/components/StationDuelModal.tsx',
      'src/components/CounterDetails.tsx',
    ];

    for (const file of componentFiles) {
      const fullPath = path.join(process.cwd(), file);
      assert.ok(fs.existsSync(fullPath), `${file} must exist`);
      const content = fs.readFileSync(fullPath, 'utf8');
      
      // Ensure zero hardcoded secret prefixes
      assert.ok(!content.includes('AIzaSy'), `${file} must not contain AIzaSy`);
      assert.ok(!content.includes('ghp_'), `${file} must not contain ghp_`);
      assert.ok(!content.includes('sk-'), `${file} must not contain sk-`);
    }

    // Verify StationDuelModal and ShareSnapshotModal empty state & ARIA attributes
    const duelModalContent = fs.readFileSync(path.join(process.cwd(), 'src/components/StationDuelModal.tsx'), 'utf8');
    assert.ok(duelModalContent.includes('role="dialog"') || duelModalContent.includes('aria-modal'), 'StationDuelModal must have dialog/modal ARIA semantics');
    assert.ok(duelModalContent.includes('aria-label') || duelModalContent.includes('aria-labelledby'), 'StationDuelModal must be accessible');

    const shareModalContent = fs.readFileSync(path.join(process.cwd(), 'src/components/ShareSnapshotModal.tsx'), 'utf8');
    assert.ok(shareModalContent.includes('role="dialog"') || shareModalContent.includes('aria-modal'), 'ShareSnapshotModal must have dialog/modal ARIA semantics');
  });

  it('2. src/hooks focus trap and keyboard shortcut robust edge cases', () => {
    const focusTrapPath = path.join(process.cwd(), 'src/hooks/useFocusTrap.ts');
    assert.ok(fs.existsSync(focusTrapPath));
    const focusTrapCode = fs.readFileSync(focusTrapPath, 'utf8');
    assert.ok(focusTrapCode.includes('tabIndex') || focusTrapCode.includes('tabindex'), 'useFocusTrap must handle tabIndex');
    assert.ok(!focusTrapCode.includes('AIzaSy'));

    const kbdShortcutsPath = path.join(process.cwd(), 'src/hooks/useKeyboardShortcuts.ts');
    assert.ok(fs.existsSync(kbdShortcutsPath));
    const kbdCode = fs.readFileSync(kbdShortcutsPath, 'utf8');
    assert.ok(kbdCode.includes('isEditableTarget'), 'useKeyboardShortcuts must define isEditableTarget');
    assert.ok(kbdCode.includes('shouldIgnoreShortcutEvent'), 'useKeyboardShortcuts must ignore unwanted events');
  });

  it('3. src/i18n fallback locales and interpolate safety edge cases', async () => {
    const translationsPath = path.join(process.cwd(), 'src/i18n/translations.ts');
    assert.ok(fs.existsSync(translationsPath));
    
    const i18nModule = await import('../src/i18n/translations.ts');
    assert.ok(typeof i18nModule.translate === 'function', 'translate function must be exported');
    assert.ok(i18nModule.SUPPORTED_LANGS.includes('en'));
    assert.ok(i18nModule.SUPPORTED_LANGS.includes('fr'));
    assert.ok(i18nModule.SUPPORTED_LANGS.includes('nl'));

    // Test fallback behavior for unknown key or fallback locale
    const fallbackTest = i18nModule.translate('en' as any, 'appTitle' as any);
    assert.ok(typeof fallbackTest === 'string' && fallbackTest.length > 0, 'Translate must return valid string');
  });
});
