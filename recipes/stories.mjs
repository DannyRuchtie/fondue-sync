/**
 * Storybook stories as native Figma compositions.
 *
 * Each supported story becomes an additive, source-linked recipe whose parts are
 * linked instances of the canonical library components. Stories whose render
 * function cannot be read statically (state, loops, helper components) are
 * reported in `skipped` instead of being approximated.
 */
import { clone, find, reference, variant } from "./composition-helpers.mjs";

const COMPONENTS = "@frontify/fondue/components";
const STORYBOOK = "https://fondue-components.frontify.com/";
const slug = (value) =>
  value
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .toLowerCase();

export const storyLink = (title, storyId) =>
  `${STORYBOOK}?path=/story/${slug(title.replace(/\//g, "-"))}--${slug(storyId)}`;

const isDynamic = (value) =>
  value && typeof value === "object" && "dynamic" in value;
const textOf = (node) =>
  node.children
    .filter((child) => "text" in child)
    .map((child) => child.text)
    .join(" ")
    .trim();
const kebab = (value) =>
  value
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();

/** `IconDotsVertical` -> `icon:dots-vertical`, only when the optical icon exists. */
function iconOverride(node, icons) {
  const icon = node.children.find((child) =>
    /^Icon[A-Z]/.test(child.tag ?? ""),
  );
  if (!icon) return undefined;
  const id = "icon:" + kebab(icon.tag.replace(/^Icon/, ""));
  if (!icons.has(id)) return { missing: icon.tag };
  // Only the icon swaps. Figma forbids resizing an icon inside a linked part,
  // so the library part keeps its own icon size.
  return { iconId: id };
}

const strip = (layer) => {
  delete layer.contentSlot;
  for (const child of layer.children ?? []) strip(child);
  return layer;
};

function compileCard(story, ctx) {
  const root = story.render;
  if (!root || root.tag !== "Card.Root")
    return { skip: "Render function is not a single Card.Root tree." };
  if (root.children.some((child) => "dynamic" in child))
    return { skip: "Card children are computed at runtime." };
  const notes = [];
  const shell = clone(
    find(ctx.recipes, "components/Card.Editable").variants.find(
      (v) => v.props.selected === "false" && v.props.state === "default",
    ).root,
  );
  strip(shell);
  const selected = root.props.selected === true;
  const part = (id, recipeId, props, extra = {}) =>
    reference(id, find(ctx.recipes, recipeId), props, extra);
  const banner = [];
  const content = [];
  const actions = [];
  let thumb = 0;
  let action = 0;
  for (const child of root.children) {
    if (!child.tag) continue;
    switch (child.tag) {
      case "Card.Banner": {
        const size = child.props.size === "small" ? "small" : "large";
        const tone = child.props.tone === "inverted" ? "inverted" : "dim";
        let used = false;
        child.children.forEach((inner, i) => {
          if (inner.tag === "Card.BannerImage") {
            used = true;
            const fit = inner.props.fit === "contain" ? "contain" : "cover";
            const pad = ["small", "medium", "large"].includes(
              inner.props.padding,
            )
              ? inner.props.padding
              : "none";
            banner.push(
              part("banner-image-" + i, "components/Card.BannerImage", {
                size,
                fit,
                padding: pad,
              }),
            );
          } else if (inner.tag === "Card.BannerIcon") {
            used = true;
            // The banner glyph is 40px and the swapped optical icon is smaller.
            // Figma cannot rescale an icon nested in a linked part, so the
            // library default icon is kept instead of the story's own.
            if (iconOverride(inner, ctx.icons))
              notes.push(
                "Banner icon shows the library default; the story's own icon cannot be swapped at 40px inside a linked part.",
              );
            banner.push(
              part("banner-icon-" + i, "components/Card.BannerIcon", {}),
            );
          } else if (inner.tag === "Card.BannerDescription") {
            notes.push(
              "BannerDescription hover overlay is not represented; it needs a runtime hover state.",
            );
          }
        });
        if (!used)
          banner.push(part("banner", "components/Card.Banner", { size, tone }));
        break;
      }
      case "Card.ThumbnailIcon": {
        const icon = iconOverride(child, ctx.icons);
        content.push(
          part(
            "thumbnail-" + thumb++,
            "components/Card.ThumbnailIcon",
            { state: "default" },
            icon && !icon.missing ? { instanceOverrides: { icon } } : {},
          ),
        );
        break;
      }
      case "Card.ThumbnailImage":
        content.push(
          part("thumbnail-" + thumb++, "components/Card.ThumbnailImage", {}),
        );
        break;
      case "Card.Badges":
        child.children.forEach((badge, i) => {
          if (badge.tag !== "Badge") return;
          const emphasis = badge.props.emphasis === "weak" ? "weak" : "strong";
          content.push(
            part(
              "badge-" + i,
              ctx.badgeRecipeId,
              {
                variant: "default",
                emphasis,
                size: "default",
                state: "default",
              },
              { text: textOf(badge) || "Badge" },
            ),
          );
        });
        break;
      case "Card.Title":
        content.push(
          part(
            "title",
            "components/Card.Title",
            { state: "default" },
            { text: textOf(child), padding: 0 },
          ),
        );
        break;
      case "Card.Description":
        content.push(
          part(
            "description",
            "components/Card.Description",
            { state: "default" },
            { text: textOf(child), padding: 0 },
          ),
        );
        break;
      case "Card.Action":
        child.children.forEach((button) => {
          if (button.tag !== "Card.ActionButton") {
            notes.push(
              "An action wrapper (" +
                button.tag +
                ") was reduced to its button.",
            );
            return;
          }
          const icon = iconOverride(button, ctx.icons);
          actions.push(
            part(
              "action-" + action++,
              "components/Card.ActionButton",
              { state: "default" },
              icon && !icon.missing ? { instanceOverrides: { icon } } : {},
            ),
          );
        });
        break;
      default:
        notes.push("Unsupported child " + child.tag + " was not represented.");
    }
  }
  const bannerFrame = shell.children.find((n) => n.id === "banner");
  const contentFrame = shell.children.find((n) => n.id === "content");
  const actionsFrame = shell.children.find((n) => n.id === "actions");
  bannerFrame.children = banner;
  delete bannerFrame.height;
  bannerFrame.layout = "VERTICAL";
  bannerFrame.counterAlign = "MIN";
  // Storybook lays the body out as one row: thumbnail, title + description,
  // badges, actions. Mirror that grid instead of stacking everything.
  const isThumb = (n) => n.id.startsWith("thumbnail-");
  const isText = (n) => n.id === "title" || n.id === "description";
  const isBadge = (n) => n.id.startsWith("badge-");
  const textColumn = {
    ...contentFrame,
    id: "text",
    name: "Text",
    layout: "VERTICAL",
    layoutSizingHorizontal: "FILL",
    layoutSizingVertical: "HUG",
    counterAlign: "MIN",
    padding: 0,
    paddingLeft: 0,
    paddingRight: 0,
    paddingTop: 0,
    paddingBottom: 0,
    gap: 0,
    children: content.filter(isText),
  };
  const badgeColumn = {
    ...contentFrame,
    id: "badges",
    name: "Badges",
    layout: "HORIZONTAL",
    layoutSizingHorizontal: "HUG",
    layoutSizingVertical: "HUG",
    padding: 0,
    paddingLeft: 0,
    paddingRight: 0,
    paddingTop: 0,
    paddingBottom: 0,
    gap: 4,
    children: content.filter(isBadge),
  };
  const rowChildren = [
    ...content.filter(isThumb),
    ...(textColumn.children.length ? [textColumn] : []),
    ...(badgeColumn.children.length ? [badgeColumn] : []),
    ...actions,
  ];
  const row = {
    ...contentFrame,
    id: "content",
    name: "Content",
    layout: "HORIZONTAL",
    layoutSizingHorizontal: "FILL",
    layoutSizingVertical: "HUG",
    counterAlign: "CENTER",
    primaryAlign: "MIN",
    gap: 12,
    padding: 12,
    children: rowChildren,
  };
  delete row.paddingLeft;
  delete row.paddingRight;
  delete row.paddingTop;
  delete row.paddingBottom;
  void actionsFrame;
  shell.children = [
    ...(banner.length ? [bannerFrame] : []),
    ...(rowChildren.length ? [row] : []),
  ];
  // Cards without a banner sit on the dim surface in Storybook.
  if (!banner.length)
    shell.bindings = { ...shell.bindings, fills: "color-surface-dim" };
  if (selected)
    notes.push(
      "Selected state is controlled by the story and shown unselected.",
    );
  return { root: shell, notes };
}

const compilers = { "Components/Card": compileCard };

/** Returns additive story recipes plus an honest list of stories that were not rendered. */
export function buildStoryRecipes(storyFiles, recipes, icons) {
  const iconIds = new Set(icons.map((icon) => icon.id));
  const badge = recipes.find((r) => r.id.startsWith("components/Badge/"));
  const ctx = {
    recipes,
    icons: iconIds,
    badgeRecipeId: badge?.id ?? "components/Badge/controls-001",
  };
  const out = [];
  const skipped = [];
  for (const file of storyFiles) {
    const compile = compilers[file.title];
    if (!compile) continue;
    const family = file.title.split("/").pop();
    for (const story of file.stories) {
      const result = compile(story, ctx);
      if (!result.root) {
        skipped.push({
          source: file.source,
          story: story.id,
          title: file.title,
          reason: result.skip,
        });
        continue;
      }
      const description =
        story.description || `Storybook story “${file.title} › ${story.name}”.`;
      const link = storyLink(file.title, story.id);
      out.push({
        id: `components/${family}/stories/${story.id}`,
        name: `${family}/Story · ${story.name}`,
        package: COMPONENTS,
        source: [file.source],
        status: "partial",
        limitations: [
          "Static composition of linked library parts from the released story; runtime state, hover behavior and decorators are not rendered.",
          ...result.notes,
        ],
        story: { id: story.id, title: file.title, name: story.name, link },
        documentation: {
          purpose: description,
          usage: `Reference composition for the “${story.name}” story. Duplicate it, or insert the linked parts, to reuse the arrangement in a design.`,
          properties: "",
          description: [description, `Storybook: ${link}`].join("\n\n"),
          origin: "storybook-story",
          metadataSource: file.source,
          links: [{ uri: link }],
        },
        variants: [variant({ story: story.id }, result.root)],
      });
    }
  }
  return { recipes: out, skipped };
}
