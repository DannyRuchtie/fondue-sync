import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  compactCard,
  compactCardRoot,
} from "../recipes/compact-card-proposal.mjs";
import {
  inspectCompactCard,
  insertCompactCard,
} from "../src/compact-card-proposal";
import { write } from "../src/metadata";
import { snapshot } from "../src/snapshot";
import type { Bundle } from "../src/schema";
// @ts-ignore Node companion module deliberately runs without bundling.
import { createPushService } from "../scripts/push-service.mjs";
// @ts-ignore Node companion module deliberately runs without bundling.
import * as githubTransport from "../scripts/push-github.mjs";
// @ts-ignore Node companion module deliberately runs without bundling.
import { buildCompactCardPatch } from "../scripts/push-compact-card.mjs";
const { createGitHubClient, SYNC_REPOSITORY, COMPACT_RECIPE_PATH, validPath } =
  githubTransport;

const selection = {
  id: compactCard.id,
  selectionId: "2:3",
  sourceRelease: compactCard.sourceRelease,
  sourceCommit: compactCard.sourceCommit,
};
const input = {
  kind: "card-compact",
  selection,
  title: "feat(card): add compact Figma variant",
};
const before = await readFile(
  new URL("../recipes/patterns.mjs", import.meta.url),
  "utf8",
);
const bundleFixture = {
  release: compactCard.sourceRelease,
  provenance: { commit: compactCard.sourceCommit },
  recipes: [
    { id: compactCard.baseRecipe },
    { id: compactCard.thumbnailRecipe },
  ],
} as unknown as Bundle;

test("draft recipe adds six stable Card specimens using the existing linked thumbnail, without changing other recipes", async () => {
  const file = await buildCompactCardPatch(before);
  const load = (code: string) =>
    import(
      "data:text/javascript;base64," +
        Buffer.from(code, "utf8").toString("base64")
    );
  const [oldModule, nextModule] = await Promise.all([
    load(before),
    load(file.after),
  ]);
  const add = nextModule.default.find(
    (recipe: any) => recipe.id === compactCard.recipe,
  );
  assert.equal(file.path, COMPACT_RECIPE_PATH);
  assert.equal(add.name, "Card/Compact");
  assert.equal(add.variants.length, 6);
  assert.deepEqual(
    nextModule.default.filter(
      (recipe: any) => recipe.id !== compactCard.recipe,
    ),
    oldModule.default,
  );
  for (const variant of add.variants) {
    assert.deepEqual(
      variant.root,
      compactCardRoot(
        variant.props.thumbnail,
        variant.props.state,
        compactCard,
      ),
    );
    assert.ok(
      variant.root.children.every((child: any) => child.id !== "banner"),
    );
    assert.equal(
      variant.root.children.find((child: any) => child.id === "thumbnail")
        ?.recipeId,
      variant.props.thumbnail === "icon"
        ? compactCard.thumbnailRecipe
        : undefined,
    );
  }
  await assert.rejects(buildCompactCardPatch(file.after), /already present/);
  await assert.rejects(
    buildCompactCardPatch(
      before.replace(
        "export const patternCoverage",
        "export const movedCoverage",
      ),
    ),
    /insertion point changed/,
  );
});

test("compact proposal uses only the Sync target, previews exact applicable diff, and requires approval", async () => {
  let drafts = 0;
  let targetRead: string[] = [];
  const service = createPushService({
    sessionSecret: "test-compact-secret-at-least-24-characters",
    github: {
      head() {
        throw Error("Wrong repo");
      },
    },
    syncGitHub: {
      base: "main",
      head: async () => "sync-base",
      read: async (path: string, sha: string) => {
        targetRead = [path, sha];
        return before;
      },
      createDraft: async (review: any) => {
        drafts++;
        assert.equal(review.repository, SYNC_REPOSITORY);
        return { url: "https://github.com/DannyRuchtie/fondue-sync/pull/1" };
      },
    },
  });
  const review = await service.preview(input);
  assert.equal(drafts, 0);
  assert.equal(review.repository, SYNC_REPOSITORY);
  assert.deepEqual(targetRead, [COMPACT_RECIPE_PATH, "sync-base"]);
  assert.equal(review.files.length, 1);
  assert.doesNotMatch(review.body, /figma\.com|2:3/);
  assert.match(review.diff, /^\+add\(/m);
  assert.doesNotMatch(review.diff, /^-.*Card/m);
  const tmp = await mkdtemp(join(tmpdir(), "fondue-card-preview-"));
  try {
    await mkdir(join(tmp, "recipes"));
    await writeFile(join(tmp, COMPACT_RECIPE_PATH), before);
    execFileSync("git", ["apply", "--unidiff-zero", "-"], {
      cwd: tmp,
      input: review.diff,
    });
    assert.equal(
      await readFile(join(tmp, COMPACT_RECIPE_PATH), "utf8"),
      review.files[0].after,
    );
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  const stamp = {
    previewId: review.previewId,
    fingerprint: review.fingerprint,
  };
  await assert.rejects(service.submit(stamp), /Approve/);
  await assert.rejects(
    service.submit({ ...stamp, approved: true, fingerprint: "different" }),
    /fingerprint/,
  );
  await service.submit({
    ...stamp,
    approved: true,
    repository: "Frontify/fondue",
  });
  await service.submit({ ...stamp, approved: true });
  assert.equal(drafts, 1);
  await assert.rejects(
    service.preview({
      ...input,
      selection: { ...selection, path: "package.json" },
    }),
    /matching Fondue Sync build/,
  );
  await assert.rejects(
    service.preview({
      ...input,
      selection: { ...selection, sourceRelease: "other" },
    }),
    /matching Fondue Sync build/,
  );
});

test("the Sync GitHub transport is fixed to one recipe path and rejects stale or cross-target reviews before writes", async () => {
  const calls: { url: string; method: string }[] = [];
  const client = createGitHubClient({
    repository: SYNC_REPOSITORY,
    token: "mock",
    fetchImpl: async (url: string, options: { method: string }) => {
      calls.push({ url, method: options.method });
      const payload = url.includes("/pulls?")
        ? []
        : { object: { sha: "new-base" } };
      return new Response(JSON.stringify(payload));
    },
  });
  assert.equal(
    validPath(".github/workflows/verify.yml", SYNC_REPOSITORY),
    false,
  );
  assert.equal(validPath("recipes/other.mjs", SYNC_REPOSITORY), false);
  assert.equal(validPath(COMPACT_RECIPE_PATH), false);
  const review = {
    repository: SYNC_REPOSITORY,
    baseSha: "old-base",
    fingerprint: "abcdef",
    files: [await buildCompactCardPatch(before)],
  };
  await assert.rejects(
    client.createDraft({ ...review, repository: "Frontify/fondue" }),
    /does not match/,
  );
  assert.equal(calls.length, 0);
  await assert.rejects(client.createDraft(review), /target branch changed/);
  assert.ok(
    calls.every(
      (call) =>
        call.url.includes("/repos/" + SYNC_REPOSITORY + "/") &&
        call.method === "GET",
    ),
  );
});

test("Figma review rejects an edited specimen or multi-selection and does not recognize unmarked lookalikes", async () => {
  const records = new Map<string, string>();
  const node = {
    id: "2:3",
    name: compactCard.name,
    type: "FRAME",
    children: [],
    getSharedPluginData: (_ns: string, key: string) => records.get(key) ?? "",
    setSharedPluginData: (_ns: string, key: string, value: string) => {
      records.set(key, value);
    },
    getSharedPluginDataKeys: () => [...records.keys()],
  };
  const fixture: any = {
    fileKey: "TestingFixtureKey",
    currentPage: { selection: [node] },
  };
  const bundle = bundleFixture;
  assert.equal(await inspectCompactCard(fixture, bundle), null);
  write(node, "compact-card-proposal", compactCard.id);
  write(node, "compact-card-proposal-snapshot", await snapshot(node));
  assert.deepEqual(await inspectCompactCard(fixture, bundle), selection);
  fixture.currentPage.selection = [node, { ...node, id: "2:4" }];
  await assert.rejects(inspectCompactCard(fixture, bundle), /Select only/);
  fixture.currentPage.selection = [node];
  node.name = "Edited proposal";
  await assert.rejects(inspectCompactCard(fixture, bundle), /was edited/);
});

test("insertion renders two separate bannerless examples and keeps the existing design untouched", async () => {
  let next = 0;
  const make = (type: string) => {
    const data = new Map<string, string>();
    const node: any = {
      id: `2:${++next}`,
      type,
      name: type,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      children: [],
      parent: null,
      boundVariables: {},
      async setTextStyleIdAsync(id: string) {
        this.textStyleId = id;
      },
      setBoundVariable(field: string, variable: { id: string }) {
        this.boundVariables[field] = {
          type: "VARIABLE_ALIAS",
          id: variable.id,
        };
      },
      appendChild(child: any) {
        child.remove();
        child.parent = this;
        this.children.push(child);
      },
      remove() {
        if (this.parent)
          this.parent.children = this.parent.children.filter(
            (n: any) => n !== this,
          );
        this.parent = null;
      },
      resize(width: number, height: number) {
        this.width = width;
        this.height = height;
      },
      getSharedPluginData(_ns: string, key: string) {
        return data.get(key) ?? "";
      },
      setSharedPluginData(_ns: string, key: string, value: string) {
        data.set(key, value);
      },
      getSharedPluginDataKeys() {
        return [...data.keys()];
      },
    };
    return node;
  };
  const page = make("PAGE");
  const original = make("FRAME");
  original.name = "Existing Dashboard";
  original.resize(1024, 480);
  page.appendChild(original);
  page.selection = [original];
  const originalBefore = await snapshot(original);
  const thumbnailMain = make("COMPONENT");
  thumbnailMain.createInstance = () =>
    Object.assign(make("INSTANCE"), {
      getMainComponentAsync: async () => thumbnailMain,
    });
  const variables = Object.fromEntries(
    [
      "color-surface-default",
      "color-line-subtle",
      "color-primary-default",
      "color-secondary-default",
      "border-radius-large",
      "spacing-small",
      "spacing-x-small",
      "spacing-xx-small",
    ].map((id) => ["token:" + id, { id }]),
  );
  const assets = {
    ...variables,
    "recipe:components/Card.ThumbnailIcon": { id: "thumb" },
    "style:text-body-medium-strong": { id: "strong" },
    "style:text-body-small-default": { id: "regular" },
  };
  const api: any = {
    currentPage: page,
    viewport: { center: { x: 0, y: 0 }, scrollAndZoomIntoView() {} },
    getNodeByIdAsync: async () => ({
      type: "COMPONENT_SET",
      defaultVariant: thumbnailMain,
    }),
    getStyleByIdAsync: async (id: string) => ({
      id,
      type: "TEXT",
      fontName: { family: "Diatype", style: "Regular" },
    }),
    variables: {
      getVariableByIdAsync: async (id: string) => ({
        id,
        resolvedType: id.startsWith("color-") ? "COLOR" : "FLOAT",
      }),
      setBoundVariableForPaint: (
        paint: object,
        _field: string,
        variable: { id: string },
      ) => ({
        ...paint,
        boundVariables: { color: { type: "VARIABLE_ALIAS", id: variable.id } },
      }),
    },
    createFrame() {
      const n = make("FRAME");
      page.appendChild(n);
      return n;
    },
    createText() {
      const n = make("TEXT");
      page.appendChild(n);
      return n;
    },
    async loadFontAsync() {},
  };
  const id = await insertCompactCard(api, bundleFixture, assets);
  const root = page.selection[0];
  assert.equal(id, root.id);
  assert.deepEqual(
    page.children.map((n: any) => n.id),
    [original.id, root.id],
  );
  assert.equal(await snapshot(original), originalBefore);
  const [withIcon, otherwise] = root.children;
  assert.deepEqual(
    withIcon.children.map((n: any) => n.name),
    ["thumbnail", "content"],
  );
  assert.deepEqual(
    otherwise.children.map((n: any) => n.name),
    ["content"],
  );
  assert.equal(
    await withIcon.children[0].getMainComponentAsync(),
    thumbnailMain,
  );
  assert.ok(
    (await inspectCompactCard(api, bundleFixture))?.selectionId === root.id,
  );
  withIcon.children[1].children[0].characters = "Unmapped edited content";
  await assert.rejects(inspectCompactCard(api, bundleFixture), /was edited/);
});
