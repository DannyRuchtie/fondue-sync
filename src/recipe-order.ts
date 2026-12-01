import type { Layer, Recipe } from "./schema";

/** Match the exact dependency the renderer will use, including its variant. */
export function recipeDependencies(recipes: Recipe[]) {
  const byId = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  const byFamily = new Map<string, Recipe[]>();
  for (const recipe of recipes) {
    const family = recipe.name.split("/")[0];
    const group = byFamily.get(family) ?? [];
    group.push(recipe);
    byFamily.set(family, group);
  }
  return (recipe: Recipe): Set<string> => {
    const dependencies = new Set<string>();
    const visit = (layer: Layer) => {
      if (layer.kind === "componentInstance") {
        const exact = layer.recipeId && byId.get(layer.recipeId);
        const candidates = layer.recipeId
          ? exact
            ? [exact]
            : []
          : (byFamily.get(layer.componentName ?? "") ?? []);
        const match = candidates.find((candidate) =>
          candidate.variants.some((variant) =>
            Object.entries(layer.variantProps ?? {}).every(
              ([key, value]) => variant.props[key] === value,
            ),
          ),
        );
        if (match) dependencies.add(match.id);
      }
      for (const child of layer.children ?? []) visit(child);
      for (const contents of Object.values(layer.slotContents ?? {}))
        contents.forEach(visit);
    };
    for (const variant of recipe.variants) visit(variant.root);
    return dependencies;
  };
}

export function orderRecipes(recipes: Recipe[]): Recipe[] {
  const byId = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  const dependencies = recipeDependencies(recipes);
  const completed = new Set<string>();
  const path = new Set<string>();
  const ordered: Recipe[] = [];
  const insert = (recipe: Recipe) => {
    if (path.has(recipe.id))
      throw Error(
        "Cyclic native component dependency: " +
          [...path, recipe.id].join(" -> "),
      );
    if (completed.has(recipe.id)) return;
    path.add(recipe.id);
    for (const id of dependencies(recipe)) {
      const dependency = byId.get(id)!;
      if (!recipe.story && dependency.story)
        throw Error(
          "Core component depends on a Storybook recipe: " + recipe.id,
        );
      insert(dependency);
    }
    path.delete(recipe.id);
    ordered.push(recipe);
    completed.add(recipe.id);
  };
  for (const recipe of recipes) if (!recipe.story) insert(recipe);
  for (const recipe of recipes) if (recipe.story) insert(recipe);
  return ordered;
}
