import type { Recipe } from "./schema";

export const storyOverviewPage = "Storybook";

export function storySourcePage(recipe: Recipe) {
  switch (recipe.story?.title.split("/")[0]) {
    case "Charts":
      return "Library masters - Charts";
    case "Rich Text Editor":
      return "Library masters - Rich text";
    case "Icons":
      return "Library masters - Icons";
    default:
      return "Library masters - Components";
  }
}
