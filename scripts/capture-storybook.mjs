import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readStoryCanvas } from "./read-story-canvas.mjs";

const origin = "https://fondue-components.frontify.com/";
const out = process.argv[2] ?? ".cache/storybook-capture";
const offlineIndex = process.env.FONDUE_STORYBOOK_INDEX;
const { chromium } = process.env.FONDUE_PLAYWRIGHT_MODULE
  ? await import(
      pathToFileURL(path.resolve(process.env.FONDUE_PLAYWRIGHT_MODULE)).href
    )
  : await import("playwright");
async function loadIndex() {
  if (offlineIndex) return fs.readFile(offlineIndex, "utf8");
  const response = await fetch(new URL("index.json", origin), {
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Error("Storybook index HTTP " + response.status);
  return response.text();
}
await fs.mkdir(out, { recursive: true });
const raw = await loadIndex();
const index = JSON.parse(raw);
if (index.v !== 5 || !index.entries) throw Error("Unsupported Storybook index");
const stories = Object.values(index.entries).filter(
  (entry) => entry.type === "story",
);
if (!stories.length || stories.some(({ id }) => !/^[a-z0-9_-]+$/.test(id)))
  throw Error("Invalid story index");
const prior = await fs
  .readFile(path.join(out, "index.json"), "utf8")
  .catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
if (prior && prior !== raw)
  throw Error("Use a new capture directory when Storybook's index changes.");
await fs.writeFile(path.join(out, "index.json"), raw);
const overlays = {
  dialog: ['button[data-test-id="fondue-dialog-trigger"]', "Open"],
  flyout: ['button[data-test-id="fondue-flyout-trigger"]', "Open"],
  dropdown: ['button[data-test-id="fondue-dropdown-trigger"]', "Open"],
  tooltip: ['[data-test-id="fondue-tooltip-trigger"]', "Hover"],
  select: [
    '[data-test-id="fondue-select"] [aria-haspopup], [data-test-id="fondue-select-combobox"]',
    "Open",
  ],
};
const overlayFor = (id) => overlays[/^components-([a-z]+)--/.exec(id)?.[1]];
const available = new Set(await fs.readdir(out));
const refreshStates = process.argv.includes("--refresh-interactive");
const wanted = stories.filter(
  ({ id }) => !available.has(id + ".json") || (refreshStates && overlayFor(id)),
);
const browser = await chromium.launch({
  executablePath: process.env.FONDUE_CHROME_PATH,
  headless: true,
  args: process.env.FONDUE_STORYBOOK_CDN_IP
    ? [
        "--host-resolver-rules=MAP " +
          new URL(origin).hostname +
          " " +
          process.env.FONDUE_STORYBOOK_CDN_IP,
      ]
    : [],
});
let cursor = 0;
let successes = 0;
const failures = [];
try {
  const context = await browser.newContext({
    viewport: { width: 1024, height: 900 },
    reducedMotion: "reduce",
    colorScheme: "light",
  });
  const workers = Array.from({ length: 8 }, async () => {
    let page = await context.newPage();
    try {
      for (let entry; (entry = wanted[cursor++]);) {
        try {
          const id = entry.id;
          const url = new URL("iframe.html", origin);
          url.search = new URLSearchParams({ id, viewMode: "story" });
          function ready(timeout) {
            return page.waitForFunction(
              (id) => {
                const render = window.__STORYBOOK_PREVIEW__?.currentRender;
                return (
                  render?.id === id &&
                  ["afterEach", "completed", "errored", "aborted"].includes(
                    render.phase,
                  )
                );
              },
              id,
              { timeout },
            );
          }
          async function navigate() {
            await page.goto(url.href, {
              waitUntil: "domcontentloaded",
              timeout: 10000,
            });
            await ready(6500);
          }
          if (!page.url().startsWith(origin)) {
            await navigate();
          } else {
            try {
              await page.evaluate((storyId) => {
                history.replaceState(
                  null,
                  "",
                  "?id=" + storyId + "&viewMode=story",
                );
                window.__STORYBOOK_PREVIEW__
                  .onSetCurrentStory({ storyId, viewMode: "story" })
                  .catch(() => {});
              }, id);
              await ready(2300);
            } catch {
              await navigate();
            }
          }
          const description = await page.evaluate(async (id) => {
            if (!document.body.classList.contains("sb-show-main"))
              throw Error(
                document.getElementById("error-message")?.textContent ||
                  "Story render failed",
              );
            const story =
              await window.__STORYBOOK_PREVIEW__.storyStore.loadStory({
                storyId: id,
              });
            await document.fonts.ready;
            await Promise.race([
              Promise.allSettled(
                [...document.images].map((image) => image.decode()),
              ),
              new Promise((resolve) => setTimeout(resolve, 1400)),
            ]);
            return story.parameters?.docs?.description?.story;
          }, id);
          const states = ["Default"];
          if (
            /components-card--(banner-description(?:-variants)?|actions-on-hover|actions-visibility-comparison)$/.test(
              id,
            )
          )
            states.push("Hover");
          if (id === "components-card--responsive-grid")
            states.push("Tablet", "Mobile");
          await page.evaluate(() => window.scrollTo(0, 0));
          const views = [];
          for (const state of states) {
            if (state === "Tablet" || state === "Mobile") {
              await page.setViewportSize({
                width: state === "Tablet" ? 768 : 390,
                height: 900,
              });
              await page.evaluate(
                () =>
                  new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                  ),
              );
            }
            let hover;
            try {
              if (state === "Hover") {
                hover = await context.newCDPSession(page);
                await hover.send("DOM.enable");
                await hover.send("CSS.enable");
                const { root } = await hover.send("DOM.getDocument");
                const { nodeIds } = await hover.send("DOM.querySelectorAll", {
                  nodeId: root.nodeId,
                  selector: '[data-test-id="fondue-card"]',
                });
                for (const nodeId of nodeIds)
                  await hover.send("CSS.forcePseudoState", {
                    nodeId,
                    forcedPseudoClasses: ["hover"],
                  });
                await page.waitForTimeout(330);
              }
              views.push({
                name: state,
                ...(await page.evaluate(readStoryCanvas)),
              });
            } finally {
              if (hover) await hover.detach();
            }
          }
          const interaction = overlayFor(id);
          if (interaction) {
            const [selector, state] = interaction;
            const trigger = page.locator(selector + ":visible").first();
            if ((await trigger.count()) && (await trigger.isEnabled())) {
              try {
                if (state === "Hover") await trigger.hover({ timeout: 1600 });
                else await trigger.click({ timeout: 1600 });
                await page.waitForTimeout(state === "Hover" ? 760 : 330);
                const expanded = await page.evaluate(readStoryCanvas);
                if (
                  JSON.stringify(expanded.regions) !==
                  JSON.stringify(views[0].regions)
                )
                  views.push({ name: state, ...expanded });
              } catch {
                views[0].issues.push(
                  "The interactive preview did not open in the capture.",
                );
              }
            }
          }
          await page.setViewportSize({ width: 1024, height: 900 });
          await fs.writeFile(
            path.join(out, id + ".json"),
            JSON.stringify({
              id,
              description:
                typeof description === "string" ? description.trim() : "",
              views,
            }),
          );
          successes++;
        } catch (error) {
          failures.push(entry.id);
          if (failures.length <= 8)
            console.error(entry.id, String(error).split("\n")[0]);
          await page.close();
          page = await context.newPage();
        }
        if ((successes + failures.length) % 25 === 0)
          console.log(
            `${successes + stories.length - wanted.length}/${stories.length} captured, ${failures.length} retryable`,
          );
      }
    } finally {
      await page.close();
    }
  });
  await Promise.all(workers);
  if (raw !== (await loadIndex()))
    throw Error("Storybook index changed during capture.");
  console.log(
    `${successes + stories.length - wanted.length}/${stories.length} captured`,
  );
  if (failures.length) process.exitCode = 1;
} finally {
  await browser.close();
}
