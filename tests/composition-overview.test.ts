import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { compositionOverview } from "../src/composition-overview.mjs";
import type { Bundle } from "../src/schema";

const bundle = JSON.parse(
  readFileSync(
    new URL("../bundles/fondue-13.11.1.json", import.meta.url),
    "utf8",
  ),
) as Bundle;

test("composition overview reconciles every source family with actual recipe slots", () => {
  const rows = compositionOverview(bundle);
  assert.equal(rows.length, bundle.inventory.length);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length);
  const table = rows.find((r) => r.key === "components:Table")!;
  assert.deepEqual([...new Set(table.slots.map((s) => s.name))].sort(), [
    "Cells",
    "Content",
    "Header content",
    "Rows",
  ]);
  assert.equal(table.state, "Available");
  const flyout = rows.find((r) => r.key === "components:Flyout")!;
  assert.equal(flyout.state, "Available");
  assert.deepEqual([...new Set(flyout.slots.map((s) => s.name))].sort(), [
    "Actions",
    "Body",
    "Content",
  ]);
  const dialog = rows.find((r) => r.key === "components:Dialog")!;
  assert.equal(dialog.state, "Available");
  assert.ok(dialog.slots.some((slot) => slot.name === "Side content"));
  assert.equal(
    rows.find((r) => r.key === "components:Button")!.state,
    "No slot planned",
  );
});

test("new source families appear without a manual registry entry and require review", () => {
  const next = structuredClone(bundle);
  next.inventory.push({
    ...next.inventory[0],
    package: "@frontify/fondue/components",
    name: "FuturePanel",
  });
  const row = compositionOverview(next).find(
    (r) => r.key === "components:FuturePanel",
  )!;
  assert.equal(row.state, "Needs review");
  assert.equal(row.mode, "review");
  assert.deepEqual(row.recipeIds, []);
  assert.deepEqual(row.slots, []);
});

test("planned regions never count as implemented slots when their recipes are absent", () => {
  const next = structuredClone(bundle);
  next.recipes = next.recipes.filter(
    (r) => r.id !== "components/Table.ContentCell",
  );
  assert.equal(
    compositionOverview(next).find((r) => r.key === "components:Table")!.state,
    "Partly available",
  );
  next.recipes = next.recipes.filter(
    (r) => !r.id.startsWith("components/Table."),
  );
  const row = compositionOverview(next).find(
    (r) => r.key === "components:Table",
  )!;
  assert.equal(row.state, "Needs slots");
  assert.equal(row.slots.length, 0);
  assert.deepEqual(row.regions, ["Rows", "Cells", "Cell content"]);
});

test("planned or removed source families remain visible through versioned policies", () => {
  const next = structuredClone(bundle);
  next.inventory = next.inventory.filter((entry) => entry.name !== "Dialog");
  assert.equal(
    compositionOverview(next).find((r) => r.key === "components:Dialog")!.state,
    "Not in source",
  );
  const rows = compositionOverview(bundle, {
    "components:FuturePanel": {
      mode: "content",
      regions: ["Body"],
      reason: "Planned component.",
    },
  });
  const planned = rows.find((r) => r.key === "components:FuturePanel")!;
  assert.equal(planned.state, "Not in source");
  assert.deepEqual(planned.regions, ["Body"]);
  assert.deepEqual(planned.recipeIds, []);
});

test("all 21 required families have complete slot contracts in every supported state", () => {
  const rows = compositionOverview(bundle).filter((row) => row.entryRecipeId);
  assert.equal(rows.length, 21);
  assert.ok(
    rows.every((row) => row.state === "Available"),
    JSON.stringify(rows.filter((row) => row.state !== "Available")),
  );
  const next = structuredClone(bundle);
  const flyout = next.recipes.find(
    (r) => r.id === "components/Flyout.Editable",
  )!;
  const body = flyout.variants[0].root.children!.find((n) => n.id === "body")!;
  delete body.contentSlot;
  assert.equal(
    compositionOverview(next).find((row) => row.key === "components:Flyout")!
      .state,
    "Partly available",
  );
});

test("conditional reviews remain separate from the 21 configured slot families and preserve policy modes", () => {
  const rows = compositionOverview(bundle);
  assert.equal(rows.length, 54);
  assert.equal(rows.filter((row) => row.entryRecipeId).length, 21);
  assert.equal(rows.filter((row) => row.mode === "fixed").length, 20);
  assert.equal(rows.filter((row) => row.mode === "data-driven").length, 11);
  assert.equal(rows.filter((row) => row.mode === "code-only").length, 2);
  const policies = JSON.parse(
    readFileSync(
      new URL("../recipes/composition-policies.json", import.meta.url),
      "utf8",
    ),
  );
  const coveredVariants = new Set<string>();
  for (const policy of Object.values(policies.families) as any[])
    for (const contract of policy.requiredSlots ?? []) {
      const recipe = bundle.recipes.find(
        (candidate) => candidate.id === contract.recipeId,
      );
      for (const variant of recipe?.variants ?? [])
        if (
          Object.entries(contract.when ?? {}).every(
            ([key, value]) => variant.props[key] === value,
          )
        )
          coveredVariants.add(recipe!.id + ":" + variant.id);
    }
  assert.equal(coveredVariants.size, 635);
  const conditional = rows.filter((row) => row.conditionalReview);
  assert.deepEqual(conditional.map((row) => row.key).sort(), [
    "charts:ChartHeading",
    "charts:Legend",
    "charts:Tooltip",
    "components:AssetInput",
    "components:Tag",
    "components:TextInput",
    "components:Textarea",
  ]);
  for (const row of conditional) {
    assert.equal(row.state, "No slot planned");
    assert.equal(row.entryRecipeId, undefined);
    assert.deepEqual(row.slots, []);
    assert.ok(row.conditionalReview!.regions.length > 0);
    assert.ok(row.conditionalReview!.preferredApproach.length > 0);
    for (const source of row.conditionalReview!.source) {
      assert.ok(source.path.startsWith("packages/"));
      assert.ok(Number.isInteger(source.line) && source.line > 0);
    }
  }
  const scope = rows.filter((row) => row.scopeReview);
  assert.equal(scope.length, 1);
  assert.equal(scope[0].key, "components:Accordion");
  assert.equal(scope[0].state, "Available");
  assert.deepEqual(scope[0].scopeReview!.regions, ["Header action"]);
  assert.ok(!scope[0].slots.some((slot) => slot.name === "Header action"));
});

test("generated overview describes conditional candidates without increasing installed slot coverage", async () => {
  const { compositionMarkdown } =
    await import("../src/composition-overview.mjs");
  const markdown = compositionMarkdown(compositionOverview(bundle));
  assert.match(
    markdown,
    /7 additional family candidates require a conditional composition review/,
  );
  assert.match(
    markdown,
    /1 existing-family region requires a separate scope review/,
  );
  assert.match(markdown, /21 of 21 required composition families/);
  assert.match(markdown, /20 fixed, 11 data-driven and 2 code-only/);
  assert.match(markdown, /TextInput\/TextInput\.tsx:187/);
  assert.match(markdown, /at most four image\/icon parts/);
});

test("plugin shows review counts separately and never offers conditional candidates as installed slot entries", () => {
  const elements = new Map<string, any>();
  const element = () => ({
    value: "",
    textContent: "",
    children: [] as any[],
    style: {},
    replaceChildren() {
      this.children = [];
    },
    appendChild(child: any) {
      this.children.push(child);
    },
  });
  const get = (id: string) => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const script = /<script>([\s\S]*?)<\/script>/.exec(
    readFileSync(new URL("../src/ui.html", import.meta.url), "utf8"),
  )![1];
  const context: any = {
    document: {
      getElementById: get,
      createElement: element,
      querySelectorAll: () => [],
    },
    parent: { postMessage: () => {} },
  };
  runInNewContext(script, context);
  context.onmessage({
    data: {
      pluginMessage: {
        type: "status",
        composition: compositionOverview(bundle),
        release: "test",
        fingerprint: "test-fingerprint",
        counts: {},
        gaps: [],
      },
    },
  });
  assert.match(
    get("composition-review-summary").textContent,
    /21 of 21 configured slot families available/,
  );
  assert.match(
    get("composition-review-summary").textContent,
    /7 additional family candidates for conditional review; 1 existing-family region/,
  );
  assert.equal(get("composition-entry").children.length, 21);
  assert.ok(
    !get("composition-entry").children.some((option: any) =>
      /TextInput|Textarea|AssetInput|Tag|ChartHeading|Legend/.test(
        option.value,
      ),
    ),
  );
  get("composition-search").value = "conditional review";
  get("composition-search").oninput();
  assert.equal(get("composition-rows").children.length, 7);
  for (const row of get("composition-rows").children) {
    assert.equal(row.children[2].textContent, "No slot planned");
    assert.match(row.children[3].textContent, /^Conditional candidate:/);
  }
});
