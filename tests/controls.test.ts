import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import recipes, {
  controlCoverage,
  omittedSourceStates,
} from "../recipes/controls.mjs";
const bundle = JSON.parse(
  fs.readFileSync(
    new URL("../bundles/fondue-13.11.1.json", import.meta.url),
    "utf8",
  ),
);
const tokens = new Set(bundle.tokens.map((t: any) => t.id)),
  icons = new Set(bundle.icons.map((i: any) => i.id));
const walk = (n: any, fn: (n: any) => void) => {
  fn(n);
  for (const c of n.children ?? []) walk(c, fn);
};
test("finite control matrices partition without duplicate native identities or missing source bindings", () => {
  assert.equal(new Set(recipes.map((r: any) => r.id)).size, recipes.length);
  for (const r of recipes) {
    assert.ok(r.variants.length <= 30);
    assert.equal(
      new Set(r.variants.map((v: any) => v.id)).size,
      r.variants.length,
    );
    for (const v of r.variants)
      walk(v.root, (n) => {
        for (const id of Object.values(n.bindings ?? {}))
          assert.ok(tokens.has(id as string), `${r.name}: ${id}`);
        if (n.iconId) assert.ok(icons.has(n.iconId), n.iconId);
        assert.equal(
          new Set((n.children ?? []).map((c: any) => c.id)).size,
          (n.children ?? []).length,
          `${r.name}: ${n.id}`,
        );
      });
  }
});
test("Button complete finite matrix and Checkbox all three values are represented", () => {
  const b = recipes.filter((r: any) => r.name.startsWith("Button/"));
  assert.equal(
    b.reduce((n: number, r: any) => n + r.variants.length, 0),
    864,
  );
  const props = b.flatMap((r: any) => r.variants).map((v: any) => v.props);
  assert.equal(new Set(props.map((p: any) => JSON.stringify(p))).size, 864);
  const check = controlCoverage.find((c: any) => c.name === "Checkbox");
  assert.deepEqual(check.axes.value, ["unchecked", "checked", "indeterminate"]);
  const c = recipes
    .filter((r: any) => r.name.startsWith("Checkbox/"))
    .flatMap((r: any) => r.variants);
  assert.equal(c.length, 120);
});
test("SplitButton keeps only the outer corners rounded through bundle generation", () => {
  for (const source of [recipes, bundle.recipes]) {
    const variants = source
      .filter((r: any) => r.id.startsWith("components/SplitButton/"))
      .flatMap((r: any) => r.variants);
    assert.equal(variants.length, 90);
    for (const { root } of variants) {
      for (const [id, outer, inner] of [
        ["content", "Left", "Right"],
        ["action", "Right", "Left"],
      ]) {
        const part = root.children.find((n: any) => n.id === id);
        assert.equal(part.bindings.cornerRadius, undefined);
        for (const edge of ["top", "bottom"]) {
          assert.equal(
            part.bindings[`${edge}${outer}Radius`],
            "border-radius-medium",
          );
          assert.equal(
            part.bindings[`${edge}${inner}Radius`],
            "component-constant-radius-0",
          );
        }
      }
    }
  }
});
test("upstream absent tokens remain explicit coverage gaps instead of dangling bindings", () => {
  const partial = recipes.filter((r: any) => r.status === "partial");
  assert.ok(partial.length > 0);
  assert.equal(omittedSourceStates.length, 220);
  assert.ok(
    omittedSourceStates.every((state: any) => state.reason.includes("omitted")),
  );
  assert.ok(
    partial.every((r: any) =>
      r.limitations.some((x: string) => x.includes("Source-data gap")),
    ),
  );
});

// Count every declared combination independently, including source-token defects.
test("all control axes are exhaustive apart from explicitly recorded source defects", () => {
  for (const entry of controlCoverage) {
    const expected = Object.values(entry.axes).reduce(
      (n: number, values: any) => n * values.length,
      1,
    );
    const matches = (props: Record<string, string>) =>
      Object.entries(entry.axes).every(
        ([axis, values]: [string, any]) =>
          Object.prototype.hasOwnProperty.call(props, axis) &&
          values.map(String).includes(props[axis]),
      ) &&
      Boolean(entry.axes.onContainer) ===
        Object.prototype.hasOwnProperty.call(props, "onContainer");
    const missing = omittedSourceStates.filter(
      (s) => s.recipeId.split("/")[1] === entry.name && matches(s.props),
    );
    assert.equal(entry.variants + missing.length, expected, entry.name);
    assert.equal(
      entry.supportsAllCombinations,
      missing.length === 0,
      entry.name,
    );
  }
  const danger = recipes
    .filter((r: any) => r.id.startsWith("components/Button/"))
    .flatMap((r: any) => r.variants)
    .filter((v: any) => v.props.variant === "danger");
  assert.equal(danger.length, 180);
  for (const emphasis of ["default", "weak", "strong"])
    for (const size of ["small", "medium", "large"])
      assert.equal(
        danger.filter(
          (v: any) => v.props.emphasis === emphasis && v.props.size === size,
        ).length,
        20,
      );
});
