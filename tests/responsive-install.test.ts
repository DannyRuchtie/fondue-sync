import test from "node:test";
import assert from "node:assert/strict";
import { installResponsivePacket } from "../src/responsive-install";
import { read, write } from "../src/metadata";
import type { Bundle } from "../src/schema";

test("responsive organizer rollback audit reads only example sections and tolerates native non-component property guards", async () => {
  const data = new Map<string, string>();
  const root: any = {
    children: [{ id: "page", name: "🖼️ Library / Examples" }],
    getSharedPluginData: (_: string, key: string) => data.get(key) ?? "",
    setSharedPluginData: (_: string, key: string, value: string) =>
      data.set(key, value),
  };
  const native = (id: string, type: string) =>
    new Proxy(
      {
        id,
        type,
        name: id,
        x: 0,
        y: 0,
        width: 500,
        height: 200,
        getSharedPluginData: () => "",
      },
      {
        get(target, property, receiver) {
          if (property === "componentPropertyDefinitions")
            throw Error("Not supported on native " + type);
          return Reflect.get(target, property, receiver);
        },
      },
    );
  const nodes = new Map([
    ["example-section", native("example-section", "SECTION")],
    ["example-caption", native("example-caption", "TEXT")],
  ]);
  write(
    root,
    "index",
    JSON.stringify({
      schema: 2,
      assets: {},
      collections: {},
      pages: { Examples: "page" },
      sections: {
        "examples/test": "example-section",
        "components/Button": "must-not-resolve",
      },
      sectionGuides: { "examples/test": "example-caption" },
    }),
  );
  const api: any = {
    root,
    currentPage: root.children[0],
    getNodeByIdAsync: async (id: string) => {
      assert.notEqual(id, "must-not-resolve");
      return nodes.get(id);
    },
  };
  const bundle: Bundle = {
    schemaVersion: 1,
    release: "test",
    fingerprint: "test",
    provenance: {},
    recipes: [],
    tokens: [],
    styles: [],
    icons: [],
    inventory: [],
    gaps: [],
    examples: [
      {
        id: "examples/test",
        name: "Test",
        root: { id: "screen", name: "Screen", kind: "frame" },
      },
    ],
  };
  const result: any = await installResponsivePacket(api, {
    operation: "organize",
    auditOnly: true,
    bundle,
  });
  assert.deepEqual(
    result.nodes.map((node: any) => node.id),
    ["example-section", "example-caption"],
  );
  assert.ok(
    result.nodes.every(
      (node: any) => !("componentPropertyDefinitions" in node),
    ),
  );
  const index = JSON.parse(read(root, "index"));
  index.externalAuditFixture = "x".repeat(50000);
  write(root, "index", JSON.stringify(index));
  let offset = 0;
  let checksum: string | undefined;
  const chunks: string[] = [];
  do {
    const part: any = await installResponsivePacket(api, {
      operation: "organize",
      auditOnly: true,
      auditScope: "root",
      auditChunk: { offset },
      bundle,
    });
    assert.ok(Buffer.byteLength(JSON.stringify(part)) < 48000);
    checksum ??= part.checksum;
    assert.equal(part.checksum, checksum);
    chunks.push(part.chunk);
    offset = part.nextOffset;
    if (offset === part.totalCharacters) break;
  } while (true);
  const restored = JSON.parse(chunks.join(""));
  assert.equal(
    JSON.parse(restored.rootMetadata.index).externalAuditFixture.length,
    50000,
  );
  assert.deepEqual(restored.nodes, []);
});
