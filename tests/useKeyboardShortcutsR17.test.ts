import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isEditableTarget,
  shouldIgnoreShortcutEvent,
  resolveAppShortcut,
  TAB_SHORTCUT_KEYS,
  type KeyboardEventLike,
} from "../src/hooks/useKeyboardShortcuts";

describe("src/hooks/useKeyboardShortcuts.ts: R17 Offline Edge Tests", () => {
  it("exports valid TAB_SHORTCUT_KEYS mapping", () => {
    assert.equal(TAB_SHORTCUT_KEYS.dashboard, "1");
    assert.equal(TAB_SHORTCUT_KEYS.hotspots, "2");
    assert.equal(TAB_SHORTCUT_KEYS.analytics, "3");
    assert.equal(TAB_SHORTCUT_KEYS.help, "4");
    assert.equal(TAB_SHORTCUT_KEYS.docs, "5");
  });

  it("isEditableTarget correctly identifies form controls and ARIA text roles", () => {
    assert.equal(isEditableTarget(null), false);
    assert.equal(isEditableTarget(undefined), false);

    // Standard input
    const inputEl = { tagName: "INPUT", parentElement: null };
    assert.equal(isEditableTarget(inputEl as unknown as EventTarget), true);

    // Textarea
    const textareaEl = { tagName: "TEXTAREA", parentElement: null };
    assert.equal(isEditableTarget(textareaEl as unknown as EventTarget), true);

    // Select
    const selectEl = { tagName: "SELECT", parentElement: null };
    assert.equal(isEditableTarget(selectEl as unknown as EventTarget), true);

    // contenteditable
    const ceTrue = { tagName: "DIV", isContentEditable: true, parentElement: null };
    assert.equal(isEditableTarget(ceTrue as unknown as EventTarget), true);

    const ceAttr = {
      tagName: "DIV",
      getAttribute: (name: string) => (name === "contenteditable" ? "true" : null),
      parentElement: null,
    };
    assert.equal(isEditableTarget(ceAttr as unknown as EventTarget), true);

    // ARIA roles
    const roleTextbox = {
      tagName: "DIV",
      getAttribute: (name: string) => (name === "role" ? "textbox" : null),
      parentElement: null,
    };
    assert.equal(isEditableTarget(roleTextbox as unknown as EventTarget), true);

    // Non-editable div
    const normalDiv = {
      tagName: "DIV",
      getAttribute: () => null,
      closest: () => null,
      parentElement: null,
    };
    assert.equal(isEditableTarget(normalDiv as unknown as EventTarget), false);

    // Cyclic reference check
    const cyclicNode: any = { tagName: "DIV" };
    cyclicNode.parentElement = cyclicNode;
    assert.equal(isEditableTarget(cyclicNode as unknown as EventTarget), false);
  });

  it("shouldIgnoreShortcutEvent blocks modifiers, composition, repeats, and editable targets", () => {
    assert.equal(shouldIgnoreShortcutEvent(null), true);
    assert.equal(shouldIgnoreShortcutEvent(undefined), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: "1", defaultPrevented: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: "1", isComposing: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: "1", keyCode: 229 }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: "1", repeat: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: "1", ctrlKey: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: "1", metaKey: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: "1", altKey: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: "1", shiftKey: true }), true);
    assert.equal(shouldIgnoreShortcutEvent({ key: "1", shiftKey: true }, { allowShift: true }), false);

    const editableTarget = { tagName: "INPUT" };
    assert.equal(shouldIgnoreShortcutEvent({ key: "1", target: editableTarget as unknown as EventTarget }), true);
  });

  it("resolveAppShortcut maps keys to valid tabs and action types", () => {
    // Tab 1 (Dashboard)
    const action1 = resolveAppShortcut({ key: "1" });
    assert.deepEqual(action1, { type: "tab", tab: "dashboard", key: "1" });

    // Tab 3 (Analytics)
    const action3 = resolveAppShortcut({ key: "3" });
    assert.deepEqual(action3, { type: "tab", tab: "analytics", key: "3" });

    // Toggle theme ('t')
    const actionT = resolveAppShortcut({ key: "t" });
    assert.deepEqual(actionT, { type: "toggle-theme", key: "t" });

    // Toggle chat ('g')
    const actionG = resolveAppShortcut({ key: "g" });
    assert.deepEqual(actionG, { type: "toggle-chat", key: "g" });

    // Open share ('s')
    const actionS = resolveAppShortcut({ key: "s" });
    assert.deepEqual(actionS, { type: "open-share", key: "s" });

    // Unbound key
    const actionUnknown = resolveAppShortcut({ key: "x" });
    assert.equal(actionUnknown, null);

    // Multi-char key
    const actionMulti = resolveAppShortcut({ key: "Enter" });
    assert.equal(actionMulti, null);
  });
});
