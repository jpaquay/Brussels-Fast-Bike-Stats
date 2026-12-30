import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";

describe("WCAG 2.1 AA Accessibility, Keyboard Navigation & ARIA Regression Suite", () => {
  it("1. App.tsx includes skip-to-content link pointing to #main-content", () => {
    const appPath = path.join(process.cwd(), "src", "App.tsx");
    assert.ok(fs.existsSync(appPath));
    const content = fs.readFileSync(appPath, "utf8");
    assert.match(content, /href="#main-content"/);
    assert.match(content, /id="main-content"/);
  });

  it("2. Semantic landmarks are utilized across layout and components", () => {
    const appPath = path.join(process.cwd(), "src", "App.tsx");
    const content = fs.readFileSync(appPath, "utf8");
    assert.match(content, /<header/);
    assert.match(content, /<main/);
    assert.match(content, /<nav/);

    const compDir = path.join(process.cwd(), "src", "components");
    const files = fs.readdirSync(compDir);
    let foundRoleRegion = false;
    for (const f of files) {
      if (!f.endsWith(".tsx")) continue;
      const fileText = fs.readFileSync(path.join(compDir, f), "utf8");
      if (fileText.includes('role="region"') || fileText.includes("role='region'")) {
        foundRoleRegion = true;
      }
    }
    assert.ok(foundRoleRegion, "Components must use role='region' for distinct semantic sections");
  });

  it("3. ARIA live region announcements exist for live updates and status changes", () => {
    const appPath = path.join(process.cwd(), "src", "App.tsx");
    const content = fs.readFileSync(appPath, "utf8");
    assert.ok(
      content.includes('role="status"') || content.includes('aria-live="polite"') || content.includes('aria-live'),
      "Application must provide ARIA live status announcements"
    );
  });

  it("4. Focus-visible outlines and reduced-motion safeguard are defined in index.css", () => {
    const cssPath = path.join(process.cwd(), "src", "index.css");
    assert.ok(fs.existsSync(cssPath));
    const css = fs.readFileSync(cssPath, "utf8");
    assert.match(css, /:focus-visible/);
    assert.match(css, /prefers-reduced-motion/);
  });

  it("5. Interactive icon buttons have accessible labels (aria-label)", () => {
    const compDir = path.join(process.cwd(), "src", "components");
    const files = fs.readdirSync(compDir);
    for (const f of files) {
      if (!f.endsWith(".tsx")) continue;
      const fileText = fs.readFileSync(path.join(compDir, f), "utf8");
      const buttonMatches = fileText.match(/<button[\s\S]*?>[\s\S]*?<\/button>/g) || [];
      for (const btn of buttonMatches) {
        if (btn.includes("lucide") || btn.includes("<svg") || btn.includes("size=")) {
          const hasLabel = btn.includes("aria-label") || btn.includes("title=") || btn.includes("aria-pressed");
          const textOnly = btn.replace(/<[^>]+>/g, "").trim();
          assert.ok(
            hasLabel || textOnly.length > 0,
            `Icon button in ${f} lacks aria-label, title, aria-pressed, or visible text: ${btn.slice(0, 80)}`
          );
        }
      }
    }
  });

  it("6. WCAG 2.2 SC 2.4.11 Focus Not Obscured: main scroll container reserves padding for fixed header", () => {
    const appPath = path.join(process.cwd(), "src", "App.tsx");
    const appSrc = fs.readFileSync(appPath, "utf8");
    const mainTag = /<main\b[^>]*>/.exec(appSrc)?.[0] ?? "";
    assert.match(mainTag, /scroll-pt-\d+/, "<main> must set scroll-padding-top so focused elements are not obscured by the fixed header");
  });

  it("7. WCAG 2.2 SC 1.4.3 Contrast: StationDuelModal & MapTab avoid bare low-contrast light-mode text classes", () => {
    const duelSrc = fs.readFileSync(path.join(process.cwd(), "src", "components", "StationDuelModal.tsx"), "utf8");
    const mapSrc = fs.readFileSync(path.join(process.cwd(), "src", "components", "MapTab.tsx"), "utf8");

    // No bare text-slate-400 / text-emerald-500 / text-blue-500 / text-amber-500 / text-purple-500 without dark: or placeholder:
    for (const [name, src] of [
      ["StationDuelModal.tsx", duelSrc],
      ["MapTab.tsx", mapSrc],
    ] as const) {
      const bareLowContrast = src.match(/(?<!dark:)(?<!placeholder:)\btext-(?:slate-400|emerald-500|blue-500|amber-500|purple-500)\b/g);
      assert.equal(
        bareLowContrast,
        null,
        `${name} contains bare low-contrast light-mode text classes: ${bareLowContrast?.join(", ")}`,
      );
    }
  });

  it("8. Decorative status/header icons in updated components carry aria-hidden=\"true\"", () => {
    const appSrc = fs.readFileSync(path.join(process.cwd(), "src", "App.tsx"), "utf8");
    assert.match(appSrc, /<AlertTriangle[^>]*aria-hidden="true"/);
    assert.match(appSrc, /<RefreshCw[^>]*aria-hidden="true"/);

    const mapSrc = fs.readFileSync(path.join(process.cwd(), "src", "components", "MapTab.tsx"), "utf8");
    assert.match(mapSrc, /<AlertCircle[^>]*aria-hidden="true"/);

    const duelSrc = fs.readFileSync(path.join(process.cwd(), "src", "components", "StationDuelModal.tsx"), "utf8");
    assert.match(duelSrc, /<Gauge[^>]*aria-hidden="true"/);
    assert.match(duelSrc, /<Calendar[^>]*aria-hidden="true"/);

    const counterSrc = fs.readFileSync(path.join(process.cwd(), "src", "components", "CounterDetails.tsx"), "utf8");
    assert.match(counterSrc, /<Award[^>]*aria-hidden="true"/);
  });
});
