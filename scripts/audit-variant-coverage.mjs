import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { controlCoverage, omittedSourceStates } from "../recipes/controls.mjs";
const root = new URL("../", import.meta.url).pathname;
const source = path.join(root, ".cache/release");
const bundle = JSON.parse(
  fs.readFileSync(path.join(root, "bundles/fondue-13.11.1.json"), "utf8"),
);
const walk = (p) =>
  fs
    .readdirSync(p, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory() ? walk(path.join(p, e.name)) : [path.join(p, e.name)],
    );
const files = ["components", "charts", "rte"]
  .flatMap((pkg) => walk(path.join(source, "packages", pkg, "src/components")))
  .filter(
    (p) =>
      /\.tsx?$/.test(p) &&
      !/(?:^|\/)(?:tests|__tests__)(?:\/|$)|\.(?:stories|test|spec|ct)\./.test(
        path.relative(source, p),
      ),
  );
// Resolve finite local type aliases without executing upstream code. Imported,
// generic and open-ended types remain explicit exclusions, never false passes.
const axes = [];
for (const file of files) {
  const sf = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const aliases = new Map();
  const scan = (n) => {
    if (ts.isTypeAliasDeclaration(n)) aliases.set(n.name.text, n.type);
    ts.forEachChild(n, scan);
  };
  scan(sf);
  const literals = (n, seen = new Set()) => {
    if (ts.isLiteralTypeNode(n) && ts.isStringLiteral(n.literal))
      return [n.literal.text];
    if (ts.isUnionTypeNode(n)) {
      const parts = n.types.map((x) => literals(x, seen));
      return parts.every(Boolean) ? parts.flat() : null;
    }
    if (
      ts.isTypeReferenceNode(n) &&
      ts.isIdentifier(n.typeName) &&
      aliases.has(n.typeName.text) &&
      !seen.has(n.typeName.text)
    )
      return literals(
        aliases.get(n.typeName.text),
        new Set([...seen, n.typeName.text]),
      );
    return null;
  };
  const visit = (n) => {
    if (ts.isPropertySignature(n) && n.type && n.name) {
      const prop = n.name.getText(sf).replaceAll("'", "");
      if (
        [
          "size",
          "variant",
          "emphasis",
          "rounding",
          "aspect",
          "orientation",
          "direction",
          "align",
          "weight",
          "color",
          "underline",
        ].includes(prop)
      ) {
        const values = literals(n.type);
        if (values) {
          const rel = path.relative(source, file);
          const family = rel.split(path.sep)[4];
          const recipes = bundle.recipes.filter(
            (r) =>
              !r.story &&
              r.package === "@frontify/fondue/" + rel.split(path.sep)[1] &&
              r.source.includes(rel),
          );
          const represented = [
            ...new Set(
              recipes
                .flatMap((r) => r.variants)
                .flatMap((v) =>
                  v.props[prop] === undefined ? [] : [v.props[prop]],
                ),
            ),
          ];
          axes.push({
            source: rel,
            family,
            property: prop,
            sourceValues: values,
            representedValues: represented,
            missingValues: values.filter((v) => !represented.includes(v)),
            scope:
              "Value coverage only; does not certify every compound component or combination.",
          });
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
const controlReport = {
  release: bundle.release,
  definition:
    "Every declared finite control combination is generated except explicit released-source token defects; continuous values and browser/runtime behavior are excluded.",
  coverage: controlCoverage,
  omittedSourceStates,
};
fs.writeFileSync(
  path.join(root, "docs/control-coverage.json"),
  JSON.stringify(controlReport, null, 2) + "\n",
);
const remainingReviews = {
  "Dialog:size":
    "Native fit/fullscreen size adapter is not implemented; fullscreen depends on a viewport container.",
  "Dropdown:align":
    "Trigger-relative placement requires a composed trigger/menu fixture; content-only menu does not expose alignment.",
  "Flyout:align":
    "Trigger-relative placement and collision behavior require a screen-context fixture.",
  "Select:align":
    "Menu alignment is trigger-relative and is not represented by the selected-value/content-only recipe.",
  "Badge:size":
    "Legacy internal RTE helper; not independently exported by the public RTE components index.",
  "Switch:size":
    "Legacy internal RTE helper; not independently exported by the public RTE components index.",
};
for (const axis of axes)
  if (axis.missingValues.length)
    axis.review =
      remainingReviews[axis.family + ":" + axis.property] ??
      "Native adapter requires review.";
const report = {
  release: bundle.release,
  sourceCommit: bundle.provenance.commit,
  definition:
    "Audit of direct and local-alias string-literal visual properties across components, charts and rte. Imported/open-ended types need manual review. A represented value is not proof of exhaustive compound permutations.",
  filesAudited: files.length,
  axes,
  missing: axes.filter((a) => a.missingValues.length),
  limitations: bundle.inventory
    .filter((i) => i.status !== "supported")
    .map((i) => ({ name: i.name, status: i.status })),
};
// Existing adapter gaps are explicit and bounded. Any newly missing finite
// value fails the release build instead of silently shipping another sample.
const knownMissing = {
  "components/Dialog:size": ["fit", "fullscreen"],
  "components/Dropdown:align": ["start", "center", "end"],
  "components/Flyout:align": ["start", "center", "end"],
  "components/Select:align": ["start", "center", "end"],
  "rte/Badge:size": ["small", "medium"],
  "rte/Switch:size": ["small", "medium"],
};
const unexpected = report.missing.filter((axis) => {
  const pkg = axis.source.split(path.sep)[1];
  const allowed =
    knownMissing[pkg + "/" + axis.family + ":" + axis.property] ?? [];
  return axis.missingValues.some((value) => !allowed.includes(value));
});
report.releaseGate = {
  unexpectedMissingAxes: unexpected.length,
  knownAdapterGaps: report.missing.length - unexpected.length,
};
fs.writeFileSync(
  path.join(root, "docs/variant-coverage.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    files: files.length,
    finiteAxes: axes.length,
    axesWithMissingValues: report.missing.length,
    controlCombinations: controlCoverage.reduce((n, c) => n + c.variants, 0),
    sourceDefects: omittedSourceStates.length,
    missing: report.missing.map((a) => ({
      source: a.source,
      property: a.property,
      missing: a.missingValues,
    })),
  }),
);

if (unexpected.length) {
  console.error(
    "New source visual values lack native adapters:",
    JSON.stringify(unexpected),
  );
  process.exitCode = 1;
}
