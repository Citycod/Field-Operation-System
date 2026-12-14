/* Local-only component evidence: no Next server, login, hosted data or API calls. */
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const assert = require("node:assert/strict");
const { chromium } = require("@playwright/test");
const vite = require.resolve("vite", {
  paths: [path.dirname(require.resolve("vitest/package.json"))],
});
const { build } = require(
  require.resolve("esbuild", { paths: [path.dirname(vite)] }),
);
const root = path.resolve(__dirname, "../../..");
const output = path.join(root, "docs/form-builder/stage3-qa");

(async () => {
  const bundled = await build({
    entryPoints: [path.join(__dirname, "calculation-evidence.tsx")],
    bundle: true,
    write: false,
    outdir: "evidence",
    jsx: "automatic",
    tsconfig: path.join(root, "apps/web/tsconfig.json"),
    define: { "process.env.NODE_ENV": '"development"' },
  });
  const js = bundled.outputFiles.find((f) => f.path.endsWith(".js")).text;
  const css = bundled.outputFiles.find((f) => f.path.endsWith(".css")).text;
  const server = http.createServer((req, res) => {
    if (req.url === "/app.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(js);
    } else if (req.url === "/app.css") {
      res.setHeader("Content-Type", "text/css");
      res.end(css);
    } else {
      res.setHeader("Content-Type", "text/html");
      res.end(
        '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><style>body{margin:0;font-family:Segoe UI,Arial,sans-serif}button,input,select,textarea{font:inherit}*{box-sizing:border-box}</style></head><body><div id="root"></div><script src="/app.js"></script></body></html>',
      );
    }
  });
  let browser;
  try {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    fs.mkdirSync(output, { recursive: true });
    await page.goto(base);
    await page.getByRole("button", { name: /Calculated Total/ }).click();
    await page.getByLabel("Advanced calculation expression").waitFor();
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      true,
    );
    await page.screenshot({
      path: path.join(output, "desktop-builder.png"),
      fullPage: true,
    });
    await page.getByText("Test with sample values", { exact: true }).click();
    await page.getByLabel("Sample amount", { exact: true }).fill("20.10");
    await page.getByLabel("Sample category", { exact: true }).fill("staff");
    await page
      .getByRole("button", { name: "Add sample row to Items", exact: true })
      .click();
    await page
      .getByLabel("Sample items row 1 quantity", { exact: true })
      .fill("2");
    await page
      .getByLabel("Sample items row 1 price", { exact: true })
      .fill("0.10");
    await page
      .getByRole("button", { name: "Run sample calculation", exact: true })
      .click();
    assert.equal(
      await page.getByLabel("Sample calculation output").textContent(),
      '"18.09"',
    );
    await page
      .locator(".fb-properties")
      .screenshot({ path: path.join(output, "calculation-test.png") });
    await page
      .getByRole("button", { name: "Calculated settings", exact: true })
      .click();
    await page
      .getByRole("button", {
        name: "Insert reference row.quantity",
        exact: true,
      })
      .waitFor();
    assert.equal(
      await page
        .getByRole("button", {
          name: "Insert reference fields.line_total",
          exact: true,
        })
        .count(),
      0,
    );
    await page.getByText("Test with sample values", { exact: true }).click();
    await page
      .getByRole("button", { name: "Add sample row to Items", exact: true })
      .click();
    await page
      .getByLabel("Sample items row 1 quantity", { exact: true })
      .fill("2");
    await page
      .getByLabel("Sample items row 1 price", { exact: true })
      .fill("0.10");
    await page
      .getByRole("button", { name: "Add sample row to Items", exact: true })
      .click();
    await page
      .getByLabel("Sample items row 2 quantity", { exact: true })
      .fill("3");
    await page
      .getByLabel("Sample items row 2 price", { exact: true })
      .fill("0.20");
    await page.getByLabel("Sample amount", { exact: true }).fill("20.10");
    await page.getByLabel("Sample category", { exact: true }).fill("staff");
    await page
      .getByRole("button", { name: "Run sample calculation", exact: true })
      .click();
    assert.equal(
      await page.getByLabel("Sample calculation output").textContent(),
      '["0.20","0.60"]',
    );
    await page
      .locator(".fb-properties")
      .screenshot({ path: path.join(output, "grid-row-calculation.png") });
    await page.getByRole("button", { name: "▷ Preview", exact: true }).click();
    const preview = page.getByRole("dialog");
    await preview.getByLabel("Amount", { exact: true }).fill("20.10");
    await preview.getByLabel("Category", { exact: true }).fill("staff");
    assert.equal(
      await preview
        .getByLabel("Calculated Total", { exact: true })
        .inputValue(),
      "18.09",
    );
    await page.screenshot({
      path: path.join(output, "renderer-preview.png"),
      fullPage: true,
    });
    for (const width of [1024, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(base);
      await page
        .getByRole("button", { name: "Save Draft", exact: true })
        .waitFor();
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      if (width === 390)
        assert.equal(
          await page
            .getByRole("button", {
              name: "▷ Preview current draft",
              exact: true,
            })
            .isVisible(),
          true,
        );
      await page.screenshot({
        path: path.join(output, `builder-${width}.png`),
        fullPage: true,
      });
    }
    for (const width of [768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`${base}/?inspector`);
      await page.getByLabel("Advanced calculation expression").waitFor();
      await page.getByText("Test with sample values", { exact: true }).click();
      await page.getByLabel("Sample amount", { exact: true }).fill("20.10");
      await page.getByLabel("Sample category", { exact: true }).fill("staff");
      await page
        .getByRole("button", { name: "Run sample calculation", exact: true })
        .click();
      assert.equal(
        await page.getByLabel("Sample calculation output").textContent(),
        '"18.09"',
      );
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        true,
      );
      const browserBox = await page.locator(".fb-calc-browser").boundingBox();
      assert.ok(browserBox && browserBox.width <= width);
      await page.screenshot({
        path: path.join(output, `inspector-${width}.png`),
        fullPage: true,
      });
    }
    assert.deepEqual(errors, []);
    console.log(
      "Browser evidence passed: desktop builder; local sample output 18.09; inspector at 768px and 390px; no horizontal overflow or page errors.",
    );
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
