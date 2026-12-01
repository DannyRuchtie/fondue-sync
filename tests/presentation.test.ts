import test from "node:test";
import assert from "node:assert/strict";
import {
  canonicalManagedPageKey,
  managedPageKey,
  managedPageName,
  Presentation,
  syncManagedPageNames,
  syncDocumentationPanels,
} from "../src/presentation";
import { SyncEngine } from "../src/engine";
import { presentationFixture } from "./presentation-fixture";

const labels = {
  Examples: "🖼️ Library / Examples",
  Thumbnail: "🔎 Thumbnail",
  "How it works": "📖 How it works",
  Foundations: "🧱 Library / Foundations",
  Animations: "🎞️ Library / Animations",
  Icons: "🔣 Library / Icons",
  Charts: "📊 Library / Charts",
  Components: "🧩 Library / Components",
  "Rich text": "✍️ Library / Rich text",
  Colors: "🎨 Library / Colors",
  "Product patterns": "🗂️ Library / Product patterns",
  "-------": "⬜ -------",
  "Library masters - Charts": "📈 Source components / Charts",
  "Library masters - Components": "🔧 Source components / Components",
  "Library masters - Icons": "🔤 Source components / Icons",
  "Library masters - Rich text": "📝 Source components / Rich text",
  "Library masters - Product patterns":
    "🏗️ Source components / Product patterns",
  "------": "⬛ ------",
};

test("page labels keep exact role emojis and recognize historical or repeated prefixes", () => {
  for (const [key, label] of Object.entries(labels)) {
    assert.equal(managedPageName(key), label);
    assert.equal(managedPageName(label), label);
    assert.equal(managedPageName("🧩 " + label), label);
    assert.equal(canonicalManagedPageKey(label), key);
  }
  assert.equal(managedPageName("Animation"), labels.Animations);
  assert.equal(managedPageName("Fondue / Animation"), labels.Animations);
  assert.equal(managedPageName("library / rich text"), labels["Rich text"]);
});

test("page organization preserves IDs, non-example order and current page, and repeats without writes", async () => {
  const f = presentationFixture();
  for (const key of Object.keys(labels)) f.sourcePage(key).name = key;
  const ids = { ...f.index.pages };
  const originalOrder = f.api.root.children.map((page) => page.id);
  const currentPage = f.api.currentPage;
  const examplesId = ids.Examples;
  await syncManagedPageNames(f.api, f.index);
  assert.equal(f.api.root.children[0].id, examplesId);
  assert.deepEqual(
    f.api.root.children.slice(1).map((page) => page.id),
    originalOrder.filter((id) => id !== examplesId),
  );
  assert.equal(f.api.currentPage, currentPage);
  assert.deepEqual(f.index.pages, ids);
  for (const [key, label] of Object.entries(labels))
    assert.equal(f.nodes.get(ids[key]).name, label);
  assert.deepEqual(
    (await syncManagedPageNames(f.api, f.index)).mutatedNodeIds,
    [],
  );
});

test("legacy alias ledger keys resolve existing pages rather than creating duplicates", async () => {
  const f = presentationFixture();
  const examples = f.sourcePage("Examples");
  delete f.index.pages.Examples;
  f.index.pages["🖼️ Library / Examples"] = examples.id;
  const components = f.sourcePage("Library masters - Components");
  delete f.index.pages["Library masters - Components"];
  f.index.pages["Source components / Components"] = components.id;
  const initialPages = f.api.root.children.length;
  const presentation = new Presentation(f.api, f.index, f.save);
  assert.equal((await presentation.page("Examples")).id, examples.id);
  const engine = new SyncEngine(f.api, f.source);
  engine.index.pages = f.index.pages;
  assert.equal(
    (await engine.page("Library masters - Components")).id,
    components.id,
  );
  assert.equal(f.api.root.children.length, initialPages);
  await syncManagedPageNames(f.api, f.index);
  assert.equal(f.index.pages.Examples, examples.id);
  assert.equal(f.index.pages["Library masters - Components"], components.id);
  assert.equal(f.index.pages["🖼️ Library / Examples"], undefined);
  assert.equal(f.index.pages["Source components / Components"], undefined);
});

test("ambiguous or missing managed page IDs stop before renaming or replacing pages", async () => {
  const f = presentationFixture();
  const components = f.sourcePage("Components");
  const other = f.sourcePage("Examples");
  const originalNames = f.api.root.children.map((page) => page.name);
  f.index.pages["Library / Components"] = other.id;
  assert.throws(() => managedPageKey(f.index, "Components"), /Ambiguous/);
  await assert.rejects(syncManagedPageNames(f.api, f.index), /Ambiguous/);
  assert.deepEqual(
    f.api.root.children.map((page) => page.name),
    originalNames,
  );
  delete f.index.pages["Library / Components"];
  f.index.pages.Examples = "missing-page";
  const engine = new SyncEngine(f.api, f.source);
  engine.index.pages = f.index.pages;
  const count = f.api.root.children.length;
  await assert.rejects(engine.page("Examples"), /identity changed/);
  await assert.rejects(
    syncManagedPageNames(f.api, f.index),
    /identity missing/,
  );
  assert.equal(f.api.root.children.length, count);
  assert.equal(components.name, "Components");
});

test("known untracked intro and divider pages are relabelled without adopting local content", async () => {
  const f = presentationFixture();
  const intro = f.api.createPage();
  intro.name = "How it works";
  const divider = f.api.createPage();
  divider.name = "-------";
  const animation = f.api.createPage();
  animation.name = "Library / Animation";
  const local = f.api.createPage();
  local.name = "My ideas";
  const index = structuredClone(f.index.pages);
  await syncManagedPageNames(f.api, f.index);
  assert.equal(intro.name, labels["How it works"]);
  assert.equal(divider.name, labels["-------"]);
  assert.equal(animation.name, labels.Animations);
  assert.equal(local.name, "My ideas");
  assert.deepEqual(f.index.pages, index);
});

test("legacy sync places Examples first while preserving page IDs and current page", async () => {
  const f = presentationFixture();
  const currentPage = f.api.currentPage;
  const bundle = {
    ...f.source,
    provenance: {},
    tokens: [],
    styles: [],
    icons: [],
    recipes: [],
    inventory: [],
    imageAssets: [],
    gaps: [],
    examples: [
      {
        id: "examples/page-order-test",
        name: "Example / Page order",
        root: {
          id: "root",
          name: "Page order",
          kind: "frame" as const,
          width: 390,
          height: 844,
        },
      },
    ],
  };
  const engine = new SyncEngine(f.api, bundle);
  const first = await engine.sync();
  assert.equal(first.complete, true, first.errors.join("\n"));
  const examplesId = engine.index.pages.Examples;
  assert.equal(f.api.root.children[0].id, examplesId);
  assert.equal(f.api.currentPage, currentPage);
  const repeat = await engine.sync();
  assert.equal(repeat.complete, true, repeat.errors.join("\n"));
  assert.equal(engine.index.pages.Examples, examplesId);
  assert.equal(f.api.root.children[0].id, examplesId);
});

test("registered Foundations documentation grows with its custom text and reflows overlapping siblings without adopting other frames", async () => {
  const f = presentationFixture();
  const page = f.sourcePage("Foundations");
  const section = f.make("SECTION", "Shadows");
  section.resize(500, 200);
  page.appendChild(section);
  const panel = f.make("FRAME", "Usage");
  panel.resize(352, 72);
  panel.x = 24;
  panel.y = 24;
  section.appendChild(panel);
  const ctx = new Presentation(f.api, f.index, f.save);
  await ctx.preflight();
  const text = await ctx.text(
    "foundation-local-copy",
    panel,
    "Original",
    "text-body-small-default",
    "color-secondary-default",
    304,
  );
  const local =
    "A custom shadow description with a last line that needs breathing room. ".repeat(
      80,
    );
  text.textAutoResize = "NONE";
  text.characters = local;
  text.resize(304, 24);
  const styleId = text.textStyleId;
  const sample = f.make("FRAME", "Shadow samples");
  sample.resize(300, 40);
  sample.x = 24;
  sample.y = 120;
  section.appendChild(sample);
  const next = f.make("SECTION", "Following section");
  next.resize(500, 100);
  next.y = 260;
  page.appendChild(next);
  const right = f.make("FRAME", "Unrelated right column");
  right.resize(200, 100);
  right.x = 1000;
  right.y = 260;
  page.appendChild(right);
  const key = "documentation/foundations/shadows";
  f.index.presentationNodes![key] = panel.id;
  const first = await syncDocumentationPanels(f.api, f.index, f.save);
  assert.ok(first.mutatedNodeIds.includes(panel.id));
  assert.equal(text.characters, local);
  assert.equal(text.textStyleId, styleId);
  assert.equal(panel.width, 352);
  assert.equal(text.width, 304);
  assert.ok(text.y + text.height <= panel.height - 24);
  assert.ok(sample.y >= panel.y + panel.height + 24);
  assert.ok(sample.y + sample.height <= section.height - 24);
  assert.ok(next.y >= section.y + section.height + 60);
  assert.equal(right.y, 260);
  const positions = [panel.height, sample.y, section.height, next.y];
  const count = f.stats().nodeCount;
  await syncDocumentationPanels(f.api, f.index, f.save);
  assert.deepEqual([panel.height, sample.y, section.height, next.y], positions);
  assert.equal(f.stats().nodeCount, count);
  assert.equal(f.index.presentationNodes![key], panel.id);
});

test("presentation resolves a uniquely owned copied text style with a new native ID", async () => {
  const f = presentationFixture();
  const id = "text-body-medium-default";
  const original = (await f.api.getStyleByIdAsync(
    f.index.assets["style:" + id].id,
  )) as TextStyle;
  const copied = (nativeId: string, owner: string) => ({
    ...original,
    id: nativeId,
    getSharedPluginData: (_namespace: string, key: string) =>
      key === "mapping" ? JSON.stringify({ id: owner }) : "",
  });
  const exact = copied("copied-style", "style:" + id);
  f.index.assets["style:" + id] = { id: "old-style", kind: "style" };
  f.api.getLocalTextStylesAsync = async () => [
    copied("unmanaged-style", ""),
    exact,
  ];
  assert.equal(
    (await new Presentation(f.api, f.index, f.save).style(id)).id,
    exact.id,
  );
  assert.equal(f.index.assets["style:" + id].id, "old-style");
  f.api.getLocalTextStylesAsync = async () => [
    exact,
    copied("second-copy", "style:" + id),
  ];
  await assert.rejects(
    () => new Presentation(f.api, f.index, f.save).style(id),
    /Multiple local copies/,
  );
});
