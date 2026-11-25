/** Export source-faithful Button support separately from the active responsive install. */
import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { build } from "esbuild";
const root = path.resolve(import.meta.dirname, "..");
const output = path.join(root, ".cache/responsive-support-v2");
await fs.mkdir(output, { recursive: true });
const bundle = JSON.parse(
  await fs.readFile(path.join(root, "bundles/fondue-13.11.1.json"), "utf8"),
);
const additions = JSON.parse(
  await fs.readFile(
    path.join(root, "recipes/responsive-additions.json"),
    "utf8",
  ),
);
// Keep the exact owning renderer methods, rather than maintaining a divergent renderer.
// TypeScript AST pruning excludes sync/update/inspection methods from this one-off bridge.
const methods = new Set([
  "fontRequest",
  "shardFor",
  "constructor",
  "save",
  "page",
  "token",
  "fontFor",
  "loadFont",
  "paint",
  "applySvgPaints",
  "applyTextTypography",
  "imageHash",
  "iconMain",
  "propertyLabel",
  "layer",
  "checkpoint",
]);
const result = await build({
  entryPoints: [path.join(root, "src/responsive-support.ts")],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "FondueSupport",
  minify: true,
  target: "es2020",
  plugins: [
    {
      name: "narrow-native-renderer",
      setup(b) {
        b.onLoad({ filter: /\/src\/engine\.ts$/ }, async (args) => {
          const source = ts.createSourceFile(
            args.path,
            await fs.readFile(args.path, "utf8"),
            ts.ScriptTarget.Latest,
            true,
            ts.ScriptKind.TS,
          );
          const nodes = source.statements.map((node) =>
            !ts.isClassDeclaration(node) || node.name?.text !== "SyncEngine"
              ? node
              : ts.factory.updateClassDeclaration(
                  node,
                  node.modifiers,
                  node.name,
                  node.typeParameters,
                  node.heritageClauses,
                  node.members.filter(
                    (m) =>
                      !ts.isMethodDeclaration(m) ||
                      methods.has(m.name?.getText(source)),
                  ),
                ),
          );
          return {
            contents: ts
              .createPrinter()
              .printFile(ts.factory.updateSourceFile(source, nodes)),
            loader: "ts",
            resolveDir: path.dirname(args.path),
          };
        });
      },
    },
  ],
});

const runtime = result.outputFiles[0].text;
await fs.writeFile(path.join(output, "runtime.js"), runtime);
const selected = new Map();
function visit(node) {
  if (node.kind === "componentInstance") {
    const recipe = bundle.recipes.find(
      (r) =>
        (node.recipeId
          ? r.id === node.recipeId
          : r.name.split("/")[0] === node.componentName) &&
        r.variants.some((v) =>
          Object.entries(node.variantProps ?? {}).every(
            ([k, value]) => v.props[k] === value,
          ),
        ),
    );
    const variant = recipe?.variants.find((v) =>
      Object.entries(node.variantProps ?? {}).every(
        ([k, value]) => v.props[k] === value,
      ),
    );
    if (recipe?.name.split("/")[0] === "Button" && variant) {
      const key = recipe.id + "::" + variant.id;
      const row = selected.get(key) ?? { recipe, variant, required: new Set() };
      for (const [key, override] of Object.entries(
        node.instanceOverrides ?? {},
      ))
        if (override.visible !== false && key !== "__root__")
          row.required.add(key.split("/").at(-1));
      selected.set(key, row);
    }
  }
  for (const child of node.children ?? []) visit(child);
}
for (const row of additions.patterns) {
  const recipe = bundle.recipes.find((r) => r.id === row.id);
  for (const id of row.variants)
    visit(recipe.variants.find((v) => v.id === id).root);
}
for (const id of additions.examples)
  visit(bundle.examples.find((e) => e.id === id).root);
const files = [];
let i = 0;
for (const { recipe, variant, required } of selected.values()) {
  if (!required.size) continue;
  const subset = {
    schemaVersion: 1,
    release: bundle.release,
    fingerprint: bundle.fingerprint,
    provenance: { rendererRevision: bundle.provenance.rendererRevision },
    tokens: [],
    styles: [],
    icons: [],
    inventory: [],
    gaps: [],
    recipes: [{ ...recipe, variants: [variant] }],
    examples: [],
  };
  const packet = {
    bundle: subset,
    recipeId: recipe.id,
    variantId: variant.id,
    required: [...required],
  };
  const stem =
    String(++i).padStart(2, "0") +
    "-" +
    recipe.id.replaceAll("/", "-") +
    "-" +
    variant.id.replaceAll(/[;=]/g, "-");
  await fs.writeFile(
    path.join(output, stem + ".packet.json"),
    JSON.stringify(packet),
  );
  const code =
    runtime +
    "\nconst p=" +
    JSON.stringify(packet) +
    "; return await FondueSupport.installResponsiveSupport(figma,p.bundle,p.recipeId,p.variantId,p.required,'REPLACE_WITH_SAVED_LEDGER_PATH');\n";
  if (code.length > 50000)
    throw Error("Support packet exceeds50K code limit: " + stem);
  await fs.writeFile(path.join(output, stem + ".call.js"), code);
  files.push({
    file: stem + ".call.js",
    characters: code.length,
    recipeId: recipe.id,
    variantId: variant.id,
    required: [...required],
  });
}
await fs.writeFile(
  path.join(output, "manifest.json"),
  JSON.stringify({ runtimeBytes: Buffer.byteLength(runtime), files }, null, 2) +
    "\n",
);
console.log(
  JSON.stringify({
    output,
    runtimeBytes: Buffer.byteLength(runtime),
    calls: files.length,
    maxCharacters: Math.max(...files.map((f) => f.characters)),
  }),
);
