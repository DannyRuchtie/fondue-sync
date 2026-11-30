import { format } from "prettier";
import {
  compactCard,
  compactCardRoot,
} from "../recipes/compact-card-proposal.mjs";
import { COMPACT_RECIPE_PATH } from "./push-github.mjs";

export function validateCompactSelection(selection) {
  const allowed = ["id", "selectionId", "sourceRelease", "sourceCommit"];
  if (
    !selection ||
    Object.keys(selection).some((key) => !allowed.includes(key)) ||
    selection.id !== compactCard.id ||
    selection.sourceRelease !== compactCard.sourceRelease ||
    selection.sourceCommit !== compactCard.sourceCommit ||
    typeof selection.selectionId !== "string" ||
    !/^\d+:\d+$/.test(selection.selectionId)
  )
    throw Error(
      "Select the supported compact Card proposal using the matching Fondue Sync build.",
    );
}

export async function buildCompactCardPatch(before) {
  const anchor = "export const patternCoverage = {";
  if (
    typeof before !== "string" ||
    before.split(anchor).length !== 2 ||
    !/\badd\(\s*"Card"\s*,/.test(before) ||
    !/\badd\(\s*"Card\.ThumbnailIcon"\s*,/.test(before)
  )
    throw Error(
      "The target's Card recipe or insertion point changed. Maintainer review is required.",
    );
  if (/\bCard[./]Compact\b|\bfunction compactCardRoot\b/.test(before))
    throw Error(
      "The compact Card is already present or reserved in the target recipe. No duplicate will be proposed.",
    );
  const {
    width,
    padding,
    gap,
    textGap,
    radius,
    title,
    description,
    thumbnailRecipe,
  } = compactCard;
  const addition = await format(
    `
    // Bannerless Card composition using the released leading thumbnail part.
    ${compactCardRoot.toString()}
    const compactCardSettings = ${JSON.stringify({ width, padding, gap, textGap, radius, title, description, thumbnailRecipe })};
    add("Card.Compact", props({ thumbnail: ["icon", "none"], state: ["default", "hover", "active"] },
      (p) => compactCardRoot(p.thumbnail, p.state, compactCardSettings)), {
      family: "Card",
      files: ["Card.ts", "CardRoot.tsx", "CardContent.tsx", "styles/card.module.scss"],
      covered: ["Bannerless horizontal Card with optional linked ThumbnailIcon", "Editable title and description", "Default, hover and active specimens"],
      limitations: ["Thumbnail is a Figma composition option, not a new React prop. Swap the icon inside the linked thumbnail.", "Selectable, banner, badge and action configurations stay on the existing Card profiles."],
    });
  `,
    { parser: "babel" },
  );
  const offset = before.indexOf(anchor);
  return {
    path: COMPACT_RECIPE_PATH,
    before,
    after: before.slice(0, offset) + addition + "\n" + before.slice(offset),
  };
}
