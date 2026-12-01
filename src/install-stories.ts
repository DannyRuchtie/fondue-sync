import { orderRecipes } from "./recipe-order";
import type { SyncEngine } from "./engine";
import type { Layer, Recipe } from "./schema";
import { read, write } from "./metadata";
import { canonical, decide } from "./plan";
import { normalizeSavedSnapshot, snapshot } from "./snapshot";
import { bundleProblems } from "./preflight";
import { managedPageKey } from "./presentation";
import { refreshGalleryPreviews } from "./galleries";
import { storySourcePage } from "./story-presentation";
type Node = any;

export type StoryInstallReport = {
  createdRecipeIds: string[];
  resumedRecipeIds: string[];
  updatedRecipeIds: string[];
  previewsAdded: number;
  indexedStories: number | null;
  missingStories: number;
  viewsWithCoreInstances: number | null;
  indexedStoryViews: number | null;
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
    for (const contents of Object.values(layer.slotContents ?? {}))
      contents.forEach(walk);
  };
  recipe.variants.forEach((variant) => walk(variant.root));
  return ids;
}

/**
 * Sync Storybook components and their linked overview previews while preserving
 * local edits. The caller establishes the normal recovery checkpoint. Story-only
 * changes do not advance the whole-file release baseline.
 */
export async function installStories(
  engine: SyncEngine,
  progress?: (message: string) => void,
): Promise<StoryInstallReport> {
  const views = engine.bundle.storyCoverage?.composition?.flatMap(
    (story) => story.views,
  );
  const report: StoryInstallReport = {
    createdRecipeIds: [],
    resumedRecipeIds: [],
    updatedRecipeIds: [],
    previewsAdded: 0,
    indexedStories: engine.bundle.storyCoverage?.indexed ?? null,
    missingStories: engine.bundle.storyCoverage?.skipped.length ?? 0,
    viewsWithCoreInstances:
      views?.filter((view) => view.components.length > 0).length ?? null,
    indexedStoryViews: views?.length ?? null,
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
  const stories = orderRecipes(engine.bundle.recipes).filter(
    (recipe) => recipe.story,
  );
  if (!stories.length) {
    report.errors.push("This plugin build contains no Storybook stories.");
    return report;
  }
  const native = stories.some((recipe) => recipe.story?.format === "native");
  const entries = new Map(
    engine
      .entries()
      .filter(({ entry }) => entry.kind === "recipe")
      .map(({ entry }) => [entry.id, entry]),
  );
  const recipes = new Map(engine.bundle.recipes.map((r) => [r.id, r]));
  const yieldToEditor = () =>
    new Promise<void>((resolve) => setTimeout(resolve, 0));
  const ready = new Set<string>();
  const targets: Array<{ recipe: Recipe; asset: Node | null; pending?: true }> =
    [];
  try {
    // Parts must already be present as managed component sets with the needed variants.
    const parts = new Set<string>();
    stories.forEach((story) =>
      storyDependencies(story).forEach((id) => parts.add(id)),
    );
    for (const id of parts) {
      const recipe = recipes.get(id);
      if (!recipe) throw Error("Missing story part definition: " + id);
      if (recipe.story?.supporting) continue;
      if (recipe.story)
        throw Error(
          "A story may only link to supporting story components: " + id,
        );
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
    for (const [ordinal, story] of stories.entries()) {
      if (progress && ordinal % 12 === 0) {
        progress(
          "Checking Storybook components " + ordinal + "/" + stories.length,
        );
        await yieldToEditor();
      }
      const ref = engine.index.assets["recipe:" + story.id];
      const asset: Node = ref
        ? await engine.api.getNodeByIdAsync(ref.id)
        : null;
      if (ref && (!asset || asset.type !== "COMPONENT_SET")) {
        report.errors.push("Restore the missing story component: " + story.id);
        continue;
      }
      if (!asset) {
        targets.push({ recipe: story, asset: null });
        continue;
      }
      const entry = entries.get("recipe:" + story.id)!;
      const baseline = JSON.parse(read(asset, "applied") || "{}");
      if (
        baseline.nodeId !== asset.id ||
        typeof baseline.snapshot !== "string" ||
        JSON.parse(read(asset, "mapping") || "{}").id !== entry.id
      ) {
        report.errors.push("Review story component ownership: " + story.id);
        continue;
      }
      const old = JSON.parse(baseline.definition);
      baseline.snapshot = normalizeSavedSnapshot(baseline.snapshot);
      const actual = await snapshot(asset);
      if (old.pending === true) {
        if (actual !== baseline.snapshot) {
          report.errors.push(
            "Pending story has local changes. Review before retrying: " +
              story.id,
          );
          continue;
        }
        targets.push({ recipe: story, asset, pending: true });
        continue;
      }
      const action = decide(entry, baseline, actual);
      if (action.action === "conflict") {
        report.errors.push("Story component has local changes: " + story.id);
        continue;
      }
      if (action.action === "update" && native) {
        try {
          engine.checkMigration(asset, story);
          targets.push({ recipe: story, asset });
        } catch (error) {
          report.errors.push(story.id + ": " + String(error));
        }
      } else {
        ready.add(story.id);
      }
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
      for (const contents of Object.values(root.slotContents ?? {}))
        contents.forEach(collect);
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
  const positions = new Map<
    string,
    { x: number; y: number; row: number; start: number; placed: number }
  >();
  const pages = new Map<string, PageNode>();
  for (const [ordinal, target] of targets.entries()) {
    if (progress && ordinal % 8 === 0) await yieldToEditor();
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
      for (const dependency of storyDependencies(recipe))
        if (
          recipes.get(dependency)?.story?.supporting &&
          !ready.has(dependency)
        )
          throw Error(
            "Supporting story component was not installed: " + dependency,
          );
      const key = storySourcePage(recipe);
      let page = pages.get(key);
      if (!page) {
        const pageId = engine.index.pages[managedPageKey(engine.index, key)];
        const resolved = pageId
          ? await engine.api.getNodeByIdAsync(pageId)
          : await engine.page(key);
        if (!resolved || resolved.type !== "PAGE")
          throw Error("Source page is missing.");
        if ("loadAsync" in resolved) await resolved.loadAsync();
        page = resolved;
        pages.set(key, page);
      }
      if (!asset) {
        const seed = engine.api.createComponent();
        page.appendChild(seed);
        seed.name = Object.entries(recipe.variants[0].props)
          .map(([k, v]) => k + "=" + v)
          .join(", ");
        asset = engine.api.combineAsVariants([seed], page);
        write(seed, "variant", recipe.variants[0].id);
        await engine.checkpoint(
          {
            ...entry,
            definition: canonical({
              ...JSON.parse(entry.definition),
              pending: true,
              variants: [],
            }),
          },
          asset,
        );
        report.createdNodeIds.push(asset.id);
      }
      const previousSize = { width: asset.width, height: asset.height };
      // Validate failed-import ownership before authorizing a new retry baseline.
      await engine.applyRecipe(recipe, asset, () => {
        applying = true;
      });
      const grew =
        asset.width > previousSize.width || asset.height > previousSize.height;
      const overlapsNeighbor =
        grew &&
        asset.parent?.id === page.id &&
        page.children.some(
          (node) =>
            node.id !== asset.id &&
            asset.x < node.x + node.width &&
            node.x < asset.x + asset.width &&
            asset.y < node.y + node.height &&
            node.y < asset.y + asset.height,
        );
      if (!target.asset || target.pending || overlapsNeighbor) {
        let position = positions.get(key);
        if (!position) {
          const start =
            Math.max(
              0,
              ...page.children
                .filter((child) => child.id !== asset.id)
                .map((child) => child.x + child.width),
            ) + 160;
          position = { x: start, y: 0, row: 0, start, placed: 0 };
          positions.set(key, position);
        }
        if (position.placed && position.placed % 4 === 0) {
          position.y += position.row + 160;
          position.x = position.start;
          position.row = 0;
        }
        asset.x = position.x;
        asset.y = position.y;
        position.x += asset.width + 160;
        position.row = Math.max(position.row, asset.height);
        position.placed++;
      }
      await engine.checkpoint(entry, asset);
      ready.add(recipe.id);
      (target.pending
        ? report.resumedRecipeIds
        : target.asset
          ? report.updatedRecipeIds
          : report.createdRecipeIds
      ).push(recipe.id);
    } catch (error) {
      if (asset && applying)
        try {
          await engine.checkpoint(
            {
              ...entry,
              definition: canonical({
                ...JSON.parse(entry.definition),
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
    }
  }
  const visibleRecipes = stories.filter(
    (recipe) => ready.has(recipe.id) && !recipe.story?.supporting,
  );
  if (native && visibleRecipes.length) {
    // A family is an independently recoverable unit. Let the desktop editor
    // save and redraw between families instead of holding the entire gallery pass.
    const families = new Map<string, Recipe[]>();
    for (const recipe of visibleRecipes) {
      const title = recipe.story!.title;
      const family = families.get(title) ?? [];
      family.push(recipe);
      families.set(title, family);
    }
    const updated = new Set(report.updatedRecipeIds);
    for (const [title, family] of [...families].sort(([a], [b]) =>
      a.localeCompare(b, "en"),
    )) {
      progress?.("Building linked Storybook previews: " + title);
      await yieldToEditor();
      try {
        const overview = await refreshGalleryPreviews(
          engine.api,
          { ...engine.bundle, recipes: family, icons: [] },
          engine.index,
          () => engine.save(),
          progress,
          family.some((recipe) => updated.has(recipe.id)),
        );
        report.previewsAdded += overview.added;
        report.errors.push(...overview.warnings);
      } catch (error) {
        report.errors.push(title + " overview: " + String(error));
      }
    }
  }
  report.complete =
    report.errors.length === 0 && (!native || report.missingStories === 0);
  return report;
}
