/** Source-faithful supplements for new responsive instances, never repairs a customized main. */
import { SyncEngine } from "./engine";
import { read, write } from "./metadata";
import { canonical } from "./plan";
import { snapshot } from "./snapshot";
import type { Bundle, Recipe } from "./schema";

export async function installResponsiveSupport(
  api: PluginAPI,
  bundle: Bundle,
  recipeId: string,
  variantId: string,
  required: string[],
  externalRollbackReceipt: string,
) {
  if (
    !externalRollbackReceipt ||
    externalRollbackReceipt.includes("REPLACE_WITH")
  )
    throw Error(
      "Save the root rollback ledger externally before installing source support.",
    );
  const engine = new SyncEngine(api, bundle);
  const recipe = bundle.recipes.find((r) => r.id === recipeId)!;
  const variant = recipe?.variants.find((v) => v.id === variantId);
  if (!recipe || !variant) throw Error("Missing full pinned source variant.");
  const ref = engine.index.assets["recipe:" + recipe.id];
  const original: any = ref ? await api.getNodeByIdAsync(ref.id) : null;
  const originalMain = original?.children.find(
    (n: any) => read(n, "variant") === variant.id,
  );
  if (!originalMain || original.type !== "COMPONENT_SET")
    throw Error("Missing canonical main identity.");
  const identities = new Set<string>();
  const visit = (node: any) => {
    identities.add(read(node, "identity"));
    for (const child of node.children ?? []) visit(child);
  };
  visit(originalMain);
  if (required.every((id) => identities.has(id)))
    return { status: "canonical-anatomy-present", recipeId, variantId };
  const key = recipe.id + "::" + variant.id;
  const prior = engine.index.responsiveSupport?.[key];
  if (prior) {
    const main = await api.getNodeByIdAsync(prior);
    if (
      !main ||
      read(main, "responsive-support-key") !== key ||
      read(main, "responsive-support-source") !== canonical(variant)
    )
      throw Error("Existing responsive support identity/source needs review.");
    return { status: "already-installed", id: main.id, key };
  }
  const originalSnapshot = await snapshot(original);
  const originalApplied = read(original, "applied");
  const supplementalId = "responsive-support/" + key;
  if (engine.index.assets["recipe:" + supplementalId])
    throw Error(
      "Interrupted source support needs review; no duplicate will be created.",
    );
  let page: any = original.parent;
  while (page && page.type !== "PAGE") page = page.parent;
  if (!page) throw Error("Canonical source page missing.");
  const seed = api.createComponent();
  page.appendChild(seed);
  seed.name = Object.entries(variant.props)
    .map(([k, v]) => k + "=" + (v.trim() || "(empty)"))
    .join(", ");
  const set = api.combineAsVariants([seed], page);
  set.name = "Responsive support / " + recipe.name + " / " + variant.id;
  set.description =
    "Pinned canonical source anatomy used only by new responsive examples; the customized original main is preserved.";
  set.x =
    Math.max(
      0,
      ...page.children
        .filter((n: any) => n.id !== set.id)
        .map((n: any) => n.x + n.width),
    ) + 160;
  set.y = 0;
  const support: Recipe = {
    ...recipe,
    id: supplementalId,
    name: set.name,
    variants: [variant],
  };
  write(seed, "variant", variant.id);
  write(seed, "variant-props", JSON.stringify(variant.props));
  await engine.checkpoint(
    {
      id: "recipe:" + supplementalId,
      kind: "recipe",
      definition: canonical({ ...support, pending: true }),
    },
    set,
  );
  await engine.layer(variant.root, set, seed, set);
  seed.name = Object.entries(variant.props)
    .map(([k, v]) => k + "=" + (v.trim() || "(empty)"))
    .join(", ");
  seed.x = 16;
  seed.y = 16;
  set.resize(seed.width + 32, seed.height + 32);
  write(seed, "responsive-support-key", key);
  write(seed, "responsive-support-source", canonical(variant));
  await engine.checkpoint(
    {
      id: "recipe:" + supplementalId,
      kind: "recipe",
      definition: canonical(support),
    },
    set,
  );
  (engine.index.responsiveSupport ??= {})[key] = seed.id;
  engine.save();
  if (
    (await snapshot(original)) !== originalSnapshot ||
    read(original, "applied") !== originalApplied
  )
    throw Error("Customized original changed unexpectedly.");
  return {
    status: "installed",
    key,
    id: seed.id,
    setId: set.id,
    originalMainId: originalMain.id,
  };
}
