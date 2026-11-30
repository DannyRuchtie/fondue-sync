// A reviewed native composition, not a Figma-to-code generator. This module is
// a proposal template; it is not part of the published bundle until approved.
export const compactCard = Object.freeze({
  id: "card-compact-v1",
  sourceRelease: "13.11.1",
  sourceCommit: "ebcc9b8579a7f862f43a2732f5a5b9c3105e6796",
  baseRecipe: "components/Card",
  thumbnailRecipe: "components/Card.ThumbnailIcon",
  recipe: "components/Card.Compact",
  width: 240,
  padding: 12,
  gap: 8,
  textGap: 4,
  radius: 8,
  title: "Connected source",
  description: "Connected",
  name: "Card / Compact · proposal",
});

// Keep this standalone so the draft patch can embed the reviewed recipe in
// patterns.mjs without depending on an unmerged plugin or accepting source text
// from Figma. `settings` is provided by this module, not the request.
export function compactCardRoot(thumbnail, state, settings) {
  const label = (id, text, fontSize, fontWeight, textStyle, color) => ({
    id,
    kind: "text",
    name: id,
    text,
    fontSize,
    fontWeight,
    lineHeight: 16,
    textStyle,
    bindings: { fills: color },
    layoutSizingHorizontal: "FILL",
  });
  return {
    id: "card",
    name: "card",
    kind: "frame",
    layout: "HORIZONTAL",
    counterAlign: "CENTER",
    width: settings.width,
    padding: settings.padding,
    gap: settings.gap,
    radius: settings.radius,
    bindings: {
      fills:
        state === "hover"
          ? "color-surface-hover"
          : state === "active"
            ? "color-surface-active"
            : "color-surface-default",
      strokes: "color-line-subtle",
      cornerRadius: "border-radius-large",
    },
    children: [
      ...(thumbnail === "icon"
        ? [
            {
              id: "thumbnail",
              name: "thumbnail",
              kind: "componentInstance",
              recipeId: settings.thumbnailRecipe,
              variantProps: { state: "default" },
            },
          ]
        : []),
      {
        id: "content",
        name: "content",
        kind: "frame",
        layout: "VERTICAL",
        gap: settings.textGap,
        layoutSizingHorizontal: "FILL",
        children: [
          label(
            "title",
            settings.title,
            14,
            500,
            "text-body-medium-strong",
            "color-primary-default",
          ),
          label(
            "description",
            settings.description,
            13,
            400,
            "text-body-small-default",
            "color-secondary-default",
          ),
        ],
      },
    ],
  };
}
