import type { Layer, Recipe } from "./schema";
export function isEditorStory(recipe: Recipe): boolean;
export function isEditorJsonPanel(layer: Layer): boolean;
export function removeEditorDiagnostics(recipe: Recipe): Recipe;
