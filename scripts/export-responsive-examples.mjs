/** Build bounded missing-only native calls. Never contacts or edits Figma. */
import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { build } from "esbuild";
import { componentPropertyGroups } from "../src/component-properties.mjs";
const root = path.resolve(import.meta.dirname, "..");
const output = path.resolve(
  root,
  process.env.FONDUE_RESPONSIVE_OUTPUT || ".cache/responsive-install",
);
await fs.rm(output, { recursive: true, force: true });
await fs.mkdir(output, { recursive: true });
const manifest = JSON.parse(
  await fs.readFile(
    path.join(root, "recipes/responsive-additions.json"),
    "utf8",
  ),
);
const bundle = JSON.parse(
  await fs.readFile(path.join(root, "bundles/fondue-13.11.1.json"), "utf8"),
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
  entryPoints: [path.join(root, "src/responsive-install.ts")],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "FondueResponsive",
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
if (runtime.length > 49600)
  throw Error(
    "Narrow runtime exceeds the native connector 50,000-character code limit; reduce the runtime before exporting.",
  );
await fs.writeFile(path.join(output, "runtime.js"), runtime);
// Include only exact selected recipe variants and their recursive anatomical dependencies.
function packetBundle(roots, seed) {
  const selected = new Map();
  function anatomy(node, fullPaths, parent = "") {
    const current = parent + "/" + node.id;
    const full = fullPaths.some((key) =>
      key === "__root__"
        ? !parent
        : key === current || current.endsWith("/" + key),
    );
    const result = full
      ? { ...node }
      : {
          id: node.id,
          kind: node.kind,
          name: node.name,
          ...(node.text !== undefined ? { text: node.text } : {}),
        };
    if (node.children)
      result.children = node.children.map((child) =>
        anatomy(child, fullPaths, current),
      );
    if (full && node.kind === "componentInstance") visit(node);
    return result;
  }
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
      if (!recipe || !variant)
        throw Error("Missing exact dependency: " + JSON.stringify(node));
      const key = recipe.id + "/" + variant.id;
      let entry = selected.get(key);
      if (!entry) {
        entry = { recipe, variant, paths: new Set() };
        selected.set(key, entry);
      }
      for (const key of Object.keys(node.instanceOverrides ?? {}))
        entry.paths.add(key);
    }
    for (const child of node.children ?? []) visit(child);
  }
  if (seed) {
    selected.set(seed.recipe.id + "/" + seed.variant.id, {
      ...seed,
      full: true,
      paths: new Set(),
    });
    visit(seed.variant.root);
  }
  for (const node of roots) visit(node);
  // Newly discovered anatomy overrides may themselves target a linked component.
  for (let pass = 0; ; pass++) {
    const before = [...selected.values()].reduce(
      (sum, entry) => sum + 1 + entry.paths.size,
      0,
    );
    for (const entry of selected.values()) {
      entry.root = entry.full
        ? entry.variant.root
        : anatomy(entry.variant.root, [...entry.paths]);
    }
    const after = [...selected.values()].reduce(
      (sum, entry) => sum + 1 + entry.paths.size,
      0,
    );
    if (after === before) break;
    if (pass > 100)
      throw Error("Recursive responsive anatomy dependencies did not settle.");
  }
  const recipes = [];
  for (const { recipe, variant, root: selectedRoot } of selected.values()) {
    let row = recipes.find((r) => r.id === recipe.id);
    if (!row) {
      row = {
        id: recipe.id,
        name: recipe.name,
        package: recipe.package,
        source: [],
        status: recipe.status,
        limitations: [],
        variants: [],
      };
      recipes.push(row);
    }
    row.variants.push({ ...variant, root: selectedRoot });
  }
  return {
    schemaVersion: 1,
    release: bundle.release,
    fingerprint: bundle.fingerprint,
    provenance: {
      commit: bundle.provenance.commit,
      rendererRevision: bundle.provenance.rendererRevision,
      consumerPresentation: bundle.provenance.consumerPresentation,
    },
    tokens: [],
    styles: [],
    icons: [],
    inventory: [],
    gaps: [],
    recipes,
    examples: [],
    imageAssets: bundle.imageAssets.map(({ id, sha256 }) => ({ id, sha256 })),
  };
}
const operations = [];
for (const addition of manifest.patterns) {
  const recipe = bundle.recipes.find((r) => r.id === addition.id);
  const groups = componentPropertyGroups(recipe, (node) =>
    JSON.stringify([node.iconId, node.width ?? 24]),
  );
  for (const variantId of addition.variants) {
    const variant = recipe.variants.find((v) => v.id === variantId);
    const packet = {
      operation: "variant",
      bundle: packetBundle([], { recipe, variant }),
      recipeId: recipe.id,
      variantId,
      labels: groups
        .filter((g) => g.variantIds.includes(variantId))
        .map(({ prefix, path, value, label }) => ({
          prefix,
          path,
          value,
          label,
        })),
    };
    operations.push(packet);
  }
}
const activeExampleIds = manifest.examples.filter((id) =>
  bundle.examples.some((example) => example.id === id),
);
for (const exampleId of activeExampleIds) {
  const example = bundle.examples.find((e) => e.id === exampleId);
  const subset = packetBundle([example.root]);
  subset.examples = [example];
  operations.push({ operation: "example", bundle: subset, exampleId });
}
const organizeBundle = packetBundle([]);
organizeBundle.examples = bundle.examples.map((e) => ({
  ...e,
  root: { id: e.root.id, name: e.root.name, kind: "frame" },
}));
operations.push({ operation: "organize", bundle: organizeBundle });
const files = [];
for (let i = 0; i < operations.length; i++) {
  const packet = operations[i];
  const stem =
    String(i + 1).padStart(2, "0") +
    "-" +
    (packet.exampleId ?? packet.recipeId ?? "organize").replaceAll("/", "-") +
    (packet.variantId ? "-" + packet.variantId.replaceAll(/[;=]/g, "-") : "");
  await fs.writeFile(
    path.join(output, stem + ".packet.json"),
    JSON.stringify(packet),
  );
  let initialization = "const packet=" + JSON.stringify(packet) + ";\n";
  const tail =
    "packet.externalRollbackReceipt='REPLACE_WITH_SAVED_LEDGER_PATH';\nreturn await FondueResponsive.installResponsivePacket(figma,packet);\n";
  // Every packet is staged: the connector accepts at most 50,000 code characters.
  {
    const raw = JSON.stringify(packet),
      chunks = raw.match(/[\s\S]{1,16000}/g);
    const key = "responsive_packet_" + i;
    for (let j = 0; j < chunks.length; j++) {
      const staged =
        "figma.root.setSharedPluginData('fondue_sync_responsive_transport'," +
        JSON.stringify(key + "_" + j) +
        "," +
        JSON.stringify(chunks[j]) +
        "); return {staged:" +
        j +
        "};\n";
      const file = stem + ".stage-" + j + ".js";
      await fs.writeFile(path.join(output, file), staged);
      files.push({
        file,
        bytes: Buffer.byteLength(staged),
        operation: "stage",
      });
    }
    initialization =
      "const packet=JSON.parse(Array.from({length:" +
      chunks.length +
      "},(_,i)=>figma.root.getSharedPluginData('fondue_sync_responsive_transport'," +
      JSON.stringify(key) +
      "+'_'+i)).join(''));\n";
  }
  const audit =
    runtime +
    initialization +
    "packet.auditOnly=true; return await FondueResponsive.installResponsivePacket(figma,packet);\n";
  if (audit.length > 50000)
    throw Error("Audit exceeds native connector code limit: " + stem);
  await fs.writeFile(path.join(output, stem + ".audit.js"), audit);
  const code = runtime + initialization + tail;
  if (code.length > 50000)
    throw Error("Mutation call exceeds native connector code limit: " + stem);
  await fs.writeFile(path.join(output, stem + ".call.js"), code);
  files.push({
    file: stem + ".call.js",
    auditFile: stem + ".audit.js",
    bytes: Buffer.byteLength(code),
    characters: code.length,
    operation: packet.operation,
    id: packet.exampleId ?? packet.recipeId,
    variantId: packet.variantId,
  });
}
await fs.writeFile(
  path.join(output, "manifest.json"),
  JSON.stringify(
    {
      runtimeBytes: Buffer.byteLength(runtime),
      originalExamples: manifest.originalExamples,
      newExamples: activeExampleIds,
      patternAdditions: manifest.patterns,
      files,
    },
    null,
    2,
  ) + "\n",
);
console.log(
  JSON.stringify({
    output,
    runtimeBytes: Buffer.byteLength(runtime),
    calls: files.length,
    maxCallBytes: Math.max(...files.map((f) => f.bytes)),
    maxCallCharacters: Math.max(...files.map((f) => f.characters ?? f.bytes)),
    variants: manifest.patterns.reduce((sum, r) => sum + r.variants.length, 0),
    examples: activeExampleIds.length,
  }),
);
