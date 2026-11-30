/** Narrow native installer: append responsive variants/examples without updating old assets. */
import { SyncEngine } from "./engine";
import { read, write } from "./metadata";
import { canonical } from "./plan";
import { snapshot, normalizeSavedSnapshot } from "./snapshot";
import { organizeSections } from "./sections";
import { syncManagedPageNames } from "./presentation";
import { exampleDestination } from "./examples-presentation";
import type { Bundle, Recipe } from "./schema";

type Label = { prefix: string; path: string; value: string; label: string };
export type ResponsivePacket = {
  operation: "variant" | "example" | "organize";
  auditOnly?: boolean;
  auditScope?: "root" | "target";
  auditChunk?: { offset: number; length?: number };
  externalRollbackReceipt?: string;
  bundle: Bundle;
  recipeId?: string;
  variantId?: string;
  exampleId?: string;
  labels?: Label[];
};

export async function installResponsivePacket(
  api: PluginAPI,
  packet: ResponsivePacket,
) {
  const engine = new SyncEngine(api, packet.bundle);
  engine.useResponsiveSupport = true;
  const initialRelease = engine.index.release,
    initialFingerprint = engine.index.fingerprint;
  if (!read(api.root, "index"))
    throw Error("Responsive additions require an existing managed library.");
  if (packet.auditOnly) {
    const rootMetadata = Object.fromEntries(
      [
        "index",
        ...Array.from({ length: 16 }, (_, i) => "index_assets_" + i),
      ].map((key) => [key, read(api.root, key)]),
    );
    const targetKey = packet.recipeId
      ? "recipe:" + packet.recipeId
      : packet.exampleId
        ? "example:" + packet.exampleId
        : undefined;
    const targets = targetKey
      ? [engine.index.assets[targetKey]?.id].filter(Boolean)
      : (packet.bundle.examples ?? []).flatMap((example) =>
          [
            engine.index.sections?.[example.id],
            engine.index.sectionGuides?.[example.id],
          ].filter(Boolean),
        );
    const nodes = [];
    for (const id of packet.auditScope === "root" ? [] : targets) {
      const node: any = await api.getNodeByIdAsync(id!);
      if (!node) throw Error("Rollback audit found a missing node: " + id);
      nodes.push({
        id: node.id,
        parentId: node.parent?.id,
        name: node.name,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
        children: node.children?.map((c: any) => c.id),
        ...("componentPropertyDefinitions" in node
          ? { componentPropertyDefinitions: node.componentPropertyDefinitions }
          : {}),
        applied: read(node, "applied"),
        snapshot: await snapshot(node),
      });
    }
    const audit = {
      operation: packet.operation,
      targetKey,
      ...(packet.auditScope === "target" ? {} : { rootMetadata }),
      nodes,
      pages: api.root.children.map((p) => ({ id: p.id, name: p.name })),
      currentPageId: api.currentPage.id,
      instruction:
        "Save this exact read-only ledger externally before acknowledging the mutation call; restore metadata through the owning read/write helpers, never by copying chunk heads alone.",
    };
    const serialized = JSON.stringify(audit);
    if (!packet.auditChunk && serialized.length <= 24000) return audit;
    let checksum = 2166136261;
    for (let i = 0; i < serialized.length; i++)
      checksum = Math.imul(checksum ^ serialized.charCodeAt(i), 16777619);
    const offset = Math.max(0, packet.auditChunk?.offset ?? 0);
    const length = Math.min(
      12000,
      Math.max(1, packet.auditChunk?.length ?? 12000),
    );
    return {
      auditRequiresChunks: true,
      totalCharacters: serialized.length,
      checksum: (checksum >>> 0).toString(16),
      offset,
      nextOffset: Math.min(serialized.length, offset + length),
      chunk: serialized.slice(offset, offset + length),
    };
  }
  if (
    !packet.externalRollbackReceipt ||
    packet.externalRollbackReceipt.includes("REPLACE_WITH")
  )
    throw Error(
      "Save the matching audit result externally first, then supply its path as externalRollbackReceipt.",
    );
  if (packet.operation === "organize") {
    await syncManagedPageNames(api, engine.index);
    const report = await organizeSections(
      api,
      { ...packet.bundle, recipes: [], icons: [] },
      engine.index,
      () => engine.save(),
    );
    return { operation: "organize", ...report };
  }
  if (packet.operation === "variant") {
    const recipe = packet.bundle.recipes.find((r) => r.id === packet.recipeId)!;
    const variant = recipe?.variants.find((v) => v.id === packet.variantId);
    if (!recipe || !variant)
      throw Error("Missing exact responsive variant definition.");
    const ref = engine.index.assets["recipe:" + recipe.id];
    const set: any = ref ? await api.getNodeByIdAsync(ref.id) : null;
    if (!set || set.type !== "COMPONENT_SET")
      throw Error("Missing managed dependency set: " + recipe.id);
    const existing = set.children.find(
      (n: any) => read(n, "variant") === variant.id,
    );
    if (existing) {
      if (read(existing, "responsive-variant-source") !== canonical(variant))
        throw Error(
          "Existing or interrupted responsive variant needs review: " +
            recipe.id +
            "/" +
            variant.id,
        );
      return {
        operation: "variant",
        id: existing.id,
        status: "already-installed",
      };
    }
    const raw = read(set, "applied");
    if (!raw) throw Error("Missing applied baseline on " + recipe.id);
    const baseline = JSON.parse(raw);
    const saved = JSON.parse(normalizeSavedSnapshot(baseline.snapshot));
    const before = JSON.parse(await snapshot(set));
    const oldChildren = [...set.children];
    const exposures: { node: InstanceNode; value: boolean }[] = [];
    const remember = (node: SceneNode) => {
      if (node.type === "INSTANCE")
        exposures.push({ node, value: node.isExposedInstance });
      if ("children" in node)
        for (const child of node.children) remember(child);
    };
    for (const child of oldChildren) remember(child);
    const positions = oldChildren.map((n: any) => [n.x, n.y]);
    // Full-recipe label grouping is computed at export time; do not regroup only the new
    // profile, which could reuse an old public property for a different text default.
    const labels = new Map<string, string>();
    for (const group of packet.labels ?? []) {
      let value = group.value;
      if (group.prefix === "Icon") {
        const [iconId, size] = JSON.parse(value);
        value = (
          await engine.iconMain({
            id: "icon",
            name: "icon",
            kind: "instance",
            iconId,
            width: size,
          })
        ).id;
      }
      labels.set(
        JSON.stringify([group.prefix, group.path, value]),
        group.label,
      );
    }
    engine.componentPropertyLabels.set(set.id, labels);
    // Existing local public defaults remain authoritative; layer() can add properties but
    // must not edit old defaults and thereby change published existing instances.
    for (const key of Object.keys(set.componentPropertyDefinitions))
      engine.appliedPropertyDefaults.add(set.id + ":" + key);
    const component = api.createComponent();
    set.appendChild(component);
    write(component, "variant", variant.id);
    write(component, "responsive-variant-pending", canonical(variant));
    component.name = Object.entries(variant.props)
      .map(([k, v]) => `${k}=${v.trim() === "" ? "(empty)" : v}`)
      .join(", ");
    write(component, "variant-props", JSON.stringify(variant.props));
    component.x = 0;
    component.y =
      Math.max(0, ...oldChildren.map((n: any) => n.y + n.height)) + 40;
    const position = [component.x, component.y];
    await engine.layer(variant.root, set, component, set);
    component.name = Object.entries(variant.props)
      .map(([k, v]) => `${k}=${v.trim() === "" ? "(empty)" : v}`)
      .join(", ");
    component.description =
      "Designed responsive adaptation; not independently observed production parity.";
    component.x = position[0];
    component.y = position[1];
    set.resize(
      Math.max(set.width, component.x + component.width + 32),
      Math.max(set.height, component.y + component.height + 32),
    );
    // Figma can auto-expose corresponding instances on older variants when a new
    // profile exposes its nested controls. Restore only those recorded flags.
    for (const { node, value } of exposures)
      if (node.isExposedInstance !== value) node.isExposedInstance = value;
    const after = JSON.parse(await snapshot(set));
    if (
      canonical(before.children) !==
        canonical(after.children.slice(0, oldChildren.length)) ||
      oldChildren.some(
        (n: any, i: number) =>
          n.x !== positions[i][0] || n.y !== positions[i][1],
      )
    )
      throw Error(
        "Existing variant changed unexpectedly; preserve the file for review.",
      );
    // Merge ONLY the appended subtree and additive parent changes into the saved baseline.
    // Copying the complete live snapshot here would silently adopt historical local drift.
    const merged = JSON.parse(JSON.stringify(saved));
    merged.children = [
      ...(saved.children ?? []),
      ...after.children.slice(oldChildren.length),
    ];
    for (const dimension of ["width", "height"])
      if (typeof saved[dimension] === "number")
        merged[dimension] =
          saved[dimension] + after[dimension] - before[dimension];
    merged.componentPropertyDefinitions ??= {};
    for (const [key, value] of Object.entries(
      after.componentPropertyDefinitions ?? {},
    )) {
      if (!(key in (before.componentPropertyDefinitions ?? {})))
        merged.componentPropertyDefinitions[key] = value;
      else if (
        merged.componentPropertyDefinitions[key] &&
        Array.isArray((value as any).variantOptions)
      ) {
        const previousOptions =
          before.componentPropertyDefinitions[key]?.variantOptions ?? [];
        const additions = (value as any).variantOptions.filter(
          (item: string) => !previousOptions.includes(item),
        );
        merged.componentPropertyDefinitions[key].variantOptions = [
          ...new Set([
            ...(merged.componentPropertyDefinitions[key].variantOptions ?? []),
            ...additions,
          ]),
        ];
      }
    }
    const definition: Recipe = JSON.parse(baseline.definition);
    definition.variants = [
      ...definition.variants.filter((v) => v.id !== variant.id),
      variant,
    ];
    write(
      set,
      "applied",
      JSON.stringify({
        ...baseline,
        definition: canonical(definition),
        snapshot: canonical(merged),
      }),
    );
    write(component, "responsive-variant-source", canonical(variant));
    write(component, "responsive-variant-pending", "");
    engine.save();
    if (
      engine.index.release !== initialRelease ||
      engine.index.fingerprint !== initialFingerprint
    )
      throw Error("Global release metadata changed unexpectedly.");
    return {
      operation: "variant",
      recipeId: recipe.id,
      variantId: variant.id,
      id: component.id,
      preservedHistoricalDrift: canonical(before) !== canonical(saved),
    };
  }
  const example = packet.bundle.examples?.find(
    (e) => e.id === packet.exampleId,
  );
  if (!example) throw Error("Missing exact responsive example definition.");
  const ref = engine.index.assets["example:" + example.id];
  if (ref) {
    const existing = await api.getNodeByIdAsync(ref.id);
    if (
      !existing ||
      read(existing, "responsive-example-source") !== canonical(example)
    )
      throw Error(
        "Existing or interrupted responsive example needs review: " +
          example.id,
      );
    return { operation: "example", id: ref.id, status: "already-installed" };
  }
  const page = await engine.page(
    exampleDestination(
      example,
      packet.bundle.examples ?? [],
      engine.index.desktopOnlyExamples,
    ),
  );
  let asset: any = api.createFrame();
  page.appendChild(asset);
  const definition = {
    ...example,
    rendererRevision: packet.bundle.provenance.rendererRevision,
  };
  await engine.checkpoint(
    {
      id: "example:" + example.id,
      kind: "example",
      definition: canonical({ ...definition, pending: true }),
    },
    asset,
  );
  asset = await engine.layer(example.root, page, asset);
  asset.name = example.name;
  write(
    asset,
    "example-binding",
    JSON.stringify({
      id: example.id,
      bindings: example.bindings ?? {},
      schemaVersion: 1,
    }),
  );
  await engine.checkpoint(
    {
      id: "example:" + example.id,
      kind: "example",
      definition: canonical(definition),
    },
    asset,
  );
  write(asset, "responsive-example-source", canonical(example));
  if (
    engine.index.release !== initialRelease ||
    engine.index.fingerprint !== initialFingerprint
  )
    throw Error("Global release metadata changed unexpectedly.");
  return { operation: "example", exampleId: example.id, id: asset.id };
}
