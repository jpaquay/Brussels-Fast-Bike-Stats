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
});
