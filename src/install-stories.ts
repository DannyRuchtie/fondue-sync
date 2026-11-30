import type { SyncEngine } from "./engine";
import type { Layer, Recipe } from "./schema";
import { read, write } from "./metadata";
import { canonical } from "./plan";
import { normalizeSavedSnapshot, snapshot } from "./snapshot";
import { bundleProblems } from "./preflight";
import { managedPageKey } from "./presentation";
type Node = any;

export type StoryInstallReport = {
  createdRecipeIds: string[];
  resumedRecipeIds: string[];
  reusedRecipeIds: string[];
  createdNodeIds: string[];
  errors: string[];
  complete: boolean;
  globalFingerprintUnchanged: true;
};

/** Library parts a story composes: existing managed sets are linked, never rendered or adopted. */
export function storyDependencies(recipe: Recipe) {
  const ids = new Set<string>();
  const walk = (layer: Layer) => {
    if (layer.recipeId) ids.add(layer.recipeId);
    for (const child of layer.children ?? []) walk(child);
  };
  recipe.variants.forEach((variant) => walk(variant.root));
  return ids;
}

/**
 * Add only the missing Storybook story compositions. Everything that already
 * exists, including drifted components and pending updates, is left untouched:
 * parts are only checked for being present so stories can link to them.
 * The whole-file release and fingerprint never advance. The caller must have
 * established the ordinary recovery checkpoint.
 */
export async function installStories(
  engine: SyncEngine,
  progress?: (message: string) => void,
): Promise<StoryInstallReport> {
  const report: StoryInstallReport = {
    createdRecipeIds: [],
    resumedRecipeIds: [],
    reusedRecipeIds: [],
    createdNodeIds: [],
    errors: [],
    complete: false,
    globalFingerprintUnchanged: true,
  };
  const invalid = bundleProblems(engine.bundle);
  if (invalid.length) {
    report.errors = invalid.map((p) => p.message);
    return report;
  }
  const stories = engine.bundle.recipes.filter((recipe) => recipe.story);
  if (!stories.length) {
    report.errors.push("This plugin build contains no Storybook stories.");
    return report;
  }
  const recipes = new Map(engine.bundle.recipes.map((r) => [r.id, r]));
  const targets: Array<{ recipe: Recipe; asset: Node | null }> = [];
  try {
    // Parts must already be present as managed component sets with the needed variants.
    const parts = new Set<string>();
    stories.forEach((story) =>
      storyDependencies(story).forEach((id) => parts.add(id)),
    );
    for (const id of parts) {
      const recipe = recipes.get(id);
      if (!recipe) throw Error("Missing story part definition: " + id);
      if (recipe.story) throw Error("Stories cannot depend on stories: " + id);
      const ref = engine.index.assets["recipe:" + id];
      const set: Node = ref ? await engine.api.getNodeByIdAsync(ref.id) : null;
      if (!set || set.type !== "COMPONENT_SET")
        throw Error(
          "Import or restore this library component first, then install stories: " +
            recipe.name,
        );
      if (JSON.parse(read(set, "mapping") || "{}").id !== "recipe:" + id)
        throw Error("Managed source identity differs: " + id);
      report.reusedRecipeIds.push(id);
    }
    for (const story of stories) {
      const ref = engine.index.assets["recipe:" + story.id];
      const asset: Node = ref
        ? await engine.api.getNodeByIdAsync(ref.id)
        : null;
      if (ref && (!asset || asset.type !== "COMPONENT_SET"))
        throw Error(
          "Restore the missing story component before installation: " +
            story.id,
        );
      if (!asset) {
        targets.push({ recipe: story, asset: null });
        continue;
      }
      const baseline = JSON.parse(read(asset, "applied") || "{}");
      const old = baseline.definition ? JSON.parse(baseline.definition) : null;
      if (old?.pending === true) {
        if (
          baseline.nodeId !== asset.id ||
          typeof baseline.snapshot !== "string" ||
          (await snapshot(asset)) !== normalizeSavedSnapshot(baseline.snapshot)
        )
          throw Error(
            "Pending story has local changes. Review before retrying: " +
              story.id,
          );
        targets.push({ recipe: story, asset });
      }
      // A completed story is left exactly as the designer has it.
    }
    const tokenIds = new Set<string>();
    const styleIds = new Set<string>();
    const iconIds = new Set<string>();
    const collect = (root: Layer) => {
      Object.values(root.bindings ?? {}).forEach((id) => tokenIds.add(id));
      if (root.iconColor) tokenIds.add(root.iconColor);
      if (root.textStyle) styleIds.add(root.textStyle);
      if (root.effectStyle) styleIds.add(root.effectStyle);
      if (root.iconId) iconIds.add(root.iconId);
      for (const override of Object.values(root.instanceOverrides ?? {}))
        if (override.iconId) iconIds.add(override.iconId);
      for (const child of root.children ?? []) collect(child);
    };
    targets.forEach(({ recipe }) =>
      recipe.variants.forEach((variant) => collect(variant.root)),
    );
    for (const id of styleIds) {
      const ref = engine.index.assets["style:" + id];
      if (!ref || !(await engine.api.getStyleByIdAsync(ref.id)))
        throw Error("Import the required style first: " + id);
    }
    for (const id of tokenIds) {
      const ref = engine.index.assets["token:" + id];
      if (!ref || !(await engine.api.variables.getVariableByIdAsync(ref.id)))
        throw Error("Import the required variable first: " + id);
    }
    for (const id of iconIds) {
      const ref = engine.index.assets["icon:" + id];
      const icon = ref ? await engine.api.getNodeByIdAsync(ref.id) : null;
      if (!icon || !["COMPONENT", "COMPONENT_SET"].includes(icon.type))
        throw Error("Import the required icon first: " + id);
    }
    if (targets.length) {
      const fontErrors = await engine.preflightFonts(progress);
      if (fontErrors.length) throw Error(fontErrors.join("\n"));
    }
  } catch (error) {
    report.errors.push(String(error));
    return report;
  }
  const entries = new Map(
    engine
      .entries()
      .filter(({ entry }) => entry.kind === "recipe")
      .map(({ entry }) => [entry.id, entry]),
  );
  let position: { x: number; y: number; row: number; start: number } | null =
    null;
  let placed = 0;
  for (const target of targets) {
    const { recipe } = target;
    let asset = target.asset;
    const entry = entries.get("recipe:" + recipe.id);
    if (!entry) {
      report.errors.push("Story is missing from the plugin plan: " + recipe.id);
      break;
    }
    progress?.("Installing story: " + recipe.name);
    let applying = false;
    try {
      const key = "Library masters - Components";
      const pageId = engine.index.pages[managedPageKey(engine.index, key)];
      const page = pageId
        ? await engine.api.getNodeByIdAsync(pageId)
        : await engine.page(key);
      if (!page || page.type !== "PAGE") throw Error("Source page is missing.");
      if ("loadAsync" in page) await page.loadAsync();
      if (!position) {
        const start =
          Math.max(0, ...page.children.map((n: Node) => n.x + n.width)) + 160;
        position = { x: start, y: 0, row: 0, start };
      }
      if (!asset) {
        const seed = engine.api.createComponent();
        page.appendChild(seed);
        seed.name = "Story=" + recipe.story!.id;
        asset = engine.api.combineAsVariants([seed], page);
        write(seed, "variant", recipe.variants[0].id);
        await engine.checkpoint(
          {
            ...entry,
            definition: canonical({
              ...recipe,
              rendererRevision: engine.bundle.provenance.rendererRevision,
              pending: true,
              variants: [],
            }),
          },
          asset,
        );
        report.createdNodeIds.push(asset.id);
      }
      // Validate failed-import ownership before authorizing a new retry baseline.
      await engine.applyRecipe(recipe, asset, () => {
        applying = true;
      });
      if (placed && placed % 4 === 0) {
        position.y += position.row + 160;
        position.x = position.start;
        position.row = 0;
      }
      asset.x = position.x;
      asset.y = position.y;
      position.x += asset.width + 160;
      position.row = Math.max(position.row, asset.height);
      placed++;
      await engine.checkpoint(entry, asset);
      (target.asset ? report.resumedRecipeIds : report.createdRecipeIds).push(
        recipe.id,
      );
    } catch (error) {
      if (asset && applying)
        try {
          await engine.checkpoint(
            {
              ...entry,
              definition: canonical({
                ...recipe,
                rendererRevision: engine.bundle.provenance.rendererRevision,
                pending: true,
              }),
            },
            asset,
          );
        } catch (checkpointError) {
          report.errors.push(
            "Could not record partial installation: " + String(checkpointError),
          );
        }
      report.errors.push(recipe.id + ": " + String(error));
      break;
    }
  }
  report.complete = report.errors.length === 0;
  return report;
}
