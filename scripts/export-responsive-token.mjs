/** Export only the verified missing zero-border token. */
import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { build } from "esbuild";
const root = path.resolve(import.meta.dirname, "..");
const output = path.join(root, ".cache/responsive-token-v3");
await fs.mkdir(output, { recursive: true });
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
  entryPoints: [path.join(root, "src/responsive-token.ts")],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "FondueToken",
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
const token = bundle.tokens.find(
  (t) => t.id === "component-constant-border-width-0",
);
const subset = {
  schemaVersion: 1,
  release: bundle.release,
  fingerprint: bundle.fingerprint,
  provenance: { rendererRevision: bundle.provenance.rendererRevision },
  tokens: [token],
  styles: [],
  icons: [],
  recipes: [],
  inventory: [],
  gaps: [],
  examples: [],
};
const code =
  runtime +
  "\nreturn await FondueToken.installResponsiveToken(figma," +
  JSON.stringify(subset) +
  ",'REPLACE_WITH_SAVED_LEDGER_PATH');\n";
if (code.length > 50000) throw Error("Token support code exceeds native limit");
await fs.writeFile(path.join(output, "zero-border.call.js"), code);
await fs.writeFile(
  path.join(output, "zero-border.packet.json"),
  JSON.stringify(subset),
);
console.log(JSON.stringify({ output, characters: code.length }));
