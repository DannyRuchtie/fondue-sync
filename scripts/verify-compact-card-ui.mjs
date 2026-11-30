import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { compactCard } from "../recipes/compact-card-proposal.mjs";
import { SYNC_REPOSITORY } from "./push-github.mjs";
const { chromium } = await import(
  new URL(
    "../.cache/browser/node_modules/playwright/index.mjs",
    import.meta.url,
  )
);
const browser = await chromium.launch({ headless: true, channel: "chrome" });
try {
  const page = await browser.newPage();
  const posts = [];
  await page.route("http://localhost:3848/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = route.request().postDataJSON();
    posts.push({ path, body });
    const json =
      path === "/status"
        ? { repository: SYNC_REPOSITORY, repositories: [SYNC_REPOSITORY] }
        : path === "/preview"
          ? {
              kind: "card-compact",
              repository: SYNC_REPOSITORY,
              base: "main",
              baseSha: "reviewed-base",
              fingerprint: "reviewed",
              previewId: "preview",
              diff: '+add("Card.Compact", …)',
              blockers: [],
            }
          : { url: `https://github.com/${SYNC_REPOSITORY}/pull/42` };
    await route.fulfill({
      json,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.setContent(
    '<iframe title="Fondue plugin" style="width:480px;height:800px;border:0"></iframe>',
  );
  const selection = {
    id: compactCard.id,
    selectionId: "1:2",
    sourceRelease: compactCard.sourceRelease,
    sourceCommit: compactCard.sourceCommit,
  };
  await page.evaluate(
    ({ selection }) => {
      let inserted = false;
      window.addEventListener("message", (event) => {
        const message = event.data?.pluginMessage;
        if (message?.type === "push-insert-compact") inserted = true;
        if (
          message?.type === "push-scan" ||
          message?.type === "push-insert-compact"
        )
          event.source.postMessage(
            {
              pluginMessage: {
                type: "push-report",
                requestId: message.requestId,
                report:
                  message.type === "push-scan" && inserted
                    ? { compactCard: selection }
                    : { id: "1:2" },
              },
            },
            "*",
          );
      });
    },
    { selection },
  );
  const markup = await readFile(
    new URL("../dist/ui.html", import.meta.url),
    "utf8",
  );
  await page.locator("iframe").evaluate((frame, html) => {
    frame.srcdoc = html;
  }, markup);
  const ui = page.frameLocator("iframe");
  await ui.getByRole("tab", { name: "Push changes" }).click();
  await ui.getByText("Propose a library variant", { exact: true }).click();
  await ui
    .getByRole("button", { name: "Insert compact Card proposal" })
    .click();
  await ui
    .getByText("Proposal inserted and selected.", { exact: false })
    .waitFor();
  await ui.getByRole("button", { name: "Review selected object" }).click();
  await ui
    .getByText("Card / Compact · proposal to Fondue Sync", { exact: true })
    .waitFor();
  const preview = ui.getByRole("button", { name: "Preview PR diff" });
  assert.ok(await preview.isDisabled());
  await ui.getByText("Connect PR service", { exact: true }).click();
  await ui.getByLabel("Pairing secret").fill("mock-secret");
  await ui.getByRole("button", { name: "Connect", exact: true }).click();
  await preview.click();
  await ui.getByText("Target: " + SYNC_REPOSITORY, { exact: false }).waitFor();
  const create = ui.getByRole("button", { name: "Create draft PR" });
  assert.ok(await create.isDisabled());
  assert.ok(!posts.some((row) => row.path === "/pull-request"));
  const approve = ui.getByRole("checkbox", { name: /I reviewed the diff/ });
  await approve.check();
  await page
    .locator("iframe")
    .evaluate((frame) =>
      frame.contentWindow.postMessage(
        { pluginMessage: { type: "push-invalidated" } },
        "*",
      ),
    );
  await ui
    .getByText("Selection or document changed.", { exact: false })
    .waitFor();
  assert.ok(await ui.locator("#push-create").isDisabled());
  await ui.getByRole("button", { name: "Review selected object" }).click();
  await preview.click();
  await approve.check();
  await create.click();
  const link = ui.getByRole("link", { name: "Open draft PR" });
  await link.waitFor();
  assert.equal(
    await link.getAttribute("href"),
    `https://github.com/${SYNC_REPOSITORY}/pull/42`,
  );
  assert.deepEqual(
    posts
      .filter((row) => row.path === "/preview")
      .map((row) => row.body.selection),
    [selection, selection],
  );
  assert.deepEqual(posts.find((row) => row.path === "/pull-request").body, {
    previewId: "preview",
    fingerprint: "reviewed",
    approved: true,
  });
  console.log(
    "Compact Card UI passed: routed preview, approval, stale selection and draft result (mocked services).",
  );
} finally {
  await browser.close();
}
