import type { Layer } from "../src/schema";
export const compactCard: Readonly<{
  id: string;
  sourceRelease: string;
  sourceCommit: string;
  baseRecipe: string;
  thumbnailRecipe: string;
  recipe: string;
  width: number;
  padding: number;
  gap: number;
  textGap: number;
  radius: number;
  title: string;
  description: string;
  name: string;
}>;
export function compactCardRoot(
  thumbnail: "icon" | "none",
  state: "default" | "hover" | "active",
  settings: typeof compactCard,
): Layer;
