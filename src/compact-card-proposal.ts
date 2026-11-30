import {
  compactCard,
  compactCardRoot,
} from "../recipes/compact-card-proposal.mjs";
import { read, write } from "./metadata";
import type { Bundle } from "./schema";
import { snapshot } from "./snapshot";

const marker = "compact-card-proposal";
// Exact keys from the Fondue Sync source library, not guessed asset names.
const thumbnailKey = "93dffcab0302cc79c9f888c57198889a126b68ba";
const variableKeys = {
  "color-surface-default": "5baff7f7ce2383944c507f9b7a7de2623fcd964c",
  "color-line-subtle": "9bccb05e1513d8a0a9ab6b41bfdb403bd9817d10",
  "color-primary-default": "ef2999f0df4b909c9b7b252398226d32cae2a52a",
  "color-secondary-default": "ee61ddf808e900414d80a318368cce4eca2d1d2f",
  "border-radius-large": "d40efefaa309849e5c246f3102a92b9fa3de32aa",
  "spacing-small": "17b67f5a5580d1169214d2157a1462874dbea0b9",
  "spacing-x-small": "1f8f4e7e1de85d5abc3c04a229284e9aab23a39b",
  "spacing-xx-small": "59f3b0774d0bd347bd916542816029ff727df440",
} as const;
const textStyleKeys = {
  "text-body-medium-strong": "cd896945a93ed487e9f9450042c2e5a2dce36e7f",
  "text-body-small-default": "5acaf07fbab9b0d38eba02ab0e2806e540542563",
} as const;
type Assets = Record<string, { id: string }>;
export type CompactCardSelection = {
  id: string;
  selectionId: string;
  sourceRelease: string;
  sourceCommit: string;
};

function checkRelease(bundle: Bundle) {
  if (
    bundle.release !== compactCard.sourceRelease ||
    bundle.provenance.commit !== compactCard.sourceCommit ||
    ![compactCard.baseRecipe, compactCard.thumbnailRecipe].every((id) =>
      bundle.recipes.some((recipe) => recipe.id === id),
    )
  )
    throw Error(
      "This Fondue release needs a reviewed compact Card mapping before proposing changes.",
    );
}

export async function inspectCompactCard(
  api: PluginAPI,
  bundle: Bundle,
): Promise<CompactCardSelection | null> {
  const selection = api.currentPage.selection;
  const marked = selection.filter(
    (node) => node.type === "FRAME" && !!read(node, marker),
  );
  if (!marked.length) return null;
  if (selection.length !== 1)
    throw Error("Select only the compact Card proposal frame.");
  checkRelease(bundle);
  const node = marked[0];
  if (
    read(node, marker) !== compactCard.id ||
    read(node, marker + "-snapshot") !== (await snapshot(node))
  )
    throw Error(
      "The compact Card proposal was edited or comes from a different template. Insert a fresh proposal to preview the supported change.",
    );
  return {
    id: compactCard.id,
    selectionId: node.id,
    sourceRelease: compactCard.sourceRelease,
    sourceCommit: compactCard.sourceCommit,
  };
}

/** Creates two visual specimens, not library mains. Existing nodes are never edited. */
export async function insertCompactCard(
  api: PluginAPI,
  bundle: Bundle,
  assets: Assets = {},
) {
  checkRelease(bundle);
  const page = api.currentPage;
  const localThumbnail = assets["recipe:" + compactCard.thumbnailRecipe];
  const [thumbnail, varEntries, styleEntries] = await Promise.all([
    localThumbnail
      ? api.getNodeByIdAsync(localThumbnail.id).then((node) => {
          if (node?.type !== "COMPONENT_SET")
            throw Error("The managed Card thumbnail could not be found.");
          return node.defaultVariant;
        })
      : api.importComponentByKeyAsync(thumbnailKey),
    Promise.all(
      Object.entries(variableKeys).map(async ([name, key]) => {
        const ref = assets["token:" + name];
        const variable = ref
          ? await api.variables.getVariableByIdAsync(ref.id)
          : await api.variables.importVariableByKeyAsync(key);
        if (
          !variable ||
          variable.resolvedType !==
            (name.startsWith("color-") ? "COLOR" : "FLOAT")
        )
          throw Error(`The Fondue variable ${name} is unavailable.`);
        return [name, variable] as const;
      }),
    ),
    Promise.all(
      Object.entries(textStyleKeys).map(async ([name, key]) => {
        const ref = assets["style:" + name];
        const style = ref
          ? await api.getStyleByIdAsync(ref.id)
          : await api.importStyleByKeyAsync(key);
        if (style?.type !== "TEXT")
          throw Error(`The Fondue text style ${name} is unavailable.`);
        await api.loadFontAsync(style.fontName);
        return [name, style] as const;
      }),
    ),
  ]);
  if (api.currentPage.id !== page.id)
    throw Error(
      "The page changed before insertion. Try again on the proposal page.",
    );
  const variables = new Map(varEntries);
  const styles = new Map(styleEntries);
  const paint = (id: string) =>
    api.variables.setBoundVariableForPaint(
      { type: "SOLID", color: { r: 0, g: 0, b: 0 } },
      "color",
      variables.get(id)!,
    );
  const wrapper = api.createFrame();
  try {
    wrapper.name = compactCard.name;
    wrapper.layoutMode = "HORIZONTAL";
    wrapper.primaryAxisSizingMode = "AUTO";
    wrapper.counterAxisSizingMode = "AUTO";
    wrapper.itemSpacing = 24;
    wrapper.fills = [];
    for (const option of ["icon", "none"] as const) {
      const def = compactCardRoot(option, "default", compactCard);
      const card = api.createFrame();
      wrapper.appendChild(card);
      card.name = option === "icon" ? "With thumbnail" : "Without thumbnail";
      card.layoutMode = "HORIZONTAL";
      card.resize(compactCard.width, 1);
      card.primaryAxisSizingMode = "FIXED";
      card.counterAxisSizingMode = "AUTO";
      card.counterAxisAlignItems = "CENTER";
      card.fills = [paint(def.bindings!.fills)];
      card.strokes = [paint(def.bindings!.strokes)];
      card.cornerRadius = compactCard.radius;
      for (const corner of [
        "topLeftRadius",
        "topRightRadius",
        "bottomLeftRadius",
        "bottomRightRadius",
      ] as const)
        card.setBoundVariable(
          corner,
          variables.get(def.bindings!.cornerRadius)!,
        );
      for (const edge of [
        "paddingTop",
        "paddingRight",
        "paddingBottom",
        "paddingLeft",
      ] as const) {
        card[edge] = compactCard.padding;
        card.setBoundVariable(edge, variables.get("spacing-small")!);
      }
      card.itemSpacing = compactCard.gap;
      card.setBoundVariable("itemSpacing", variables.get("spacing-x-small")!);
      if (option === "icon") {
        const icon = thumbnail.createInstance();
        card.appendChild(icon);
        icon.name = "thumbnail";
      }
      const content = api.createFrame();
      card.appendChild(content);
      content.name = "content";
      content.layoutMode = "VERTICAL";
      content.layoutSizingHorizontal = "FILL";
      content.layoutSizingVertical = "HUG";
      content.itemSpacing = compactCard.textGap;
      content.setBoundVariable(
        "itemSpacing",
        variables.get("spacing-xx-small")!,
      );
      content.fills = [];
      for (const label of def.children!.at(-1)!.children!) {
        const node = api.createText();
        content.appendChild(node);
        node.name = label.name;
        const style = styles.get(label.textStyle!)!;
        node.fontName = style.fontName;
        await node.setTextStyleIdAsync(style.id);
        node.characters = label.text!;
        node.lineHeight = { unit: "PIXELS", value: label.lineHeight! };
        node.fills = [paint(label.bindings!.fills)];
        node.textAutoResize = "HEIGHT";
        node.layoutSizingHorizontal = "FILL";
      }
    }
    const nearby = page.selection[0]?.absoluteBoundingBox;
    const others = page.children.filter((node) => node.id !== wrapper.id);
    wrapper.x =
      Math.max(
        api.viewport.center.x,
        ...others.map((node) =>
          node.absoluteBoundingBox
            ? node.absoluteBoundingBox.x + node.absoluteBoundingBox.width
            : node.x + node.width,
        ),
      ) + 96;
    wrapper.y = nearby?.y ?? api.viewport.center.y;
    write(wrapper, marker, compactCard.id);
    write(wrapper, marker + "-snapshot", await snapshot(wrapper));
    page.selection = [wrapper];
    api.viewport.scrollAndZoomIntoView([wrapper]);
    return wrapper.id;
  } catch (error) {
    wrapper.remove();
    throw error;
  }
}
