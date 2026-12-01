/** The current Editor and Plugins stories expose this document dump beside the specimen. */
export function isEditorStory(recipe) {
  return /^rich-text-editor-(?:editor|plugins)--/.test(recipe.story?.id ?? "");
}

export function isEditorJsonPanel(layer) {
  if (
    layer.kind !== "frame" ||
    layer.name !== "pre" ||
    !(layer.x > 0) ||
    layer.width !== 384 ||
    !layer.children?.length
  )
    return false;
  function text(node) {
    return node.kind === "text"
      ? node.text
      : (node.children ?? []).map(text).join("");
  }
  try {
    const value = JSON.parse(text(layer));
    return value?.version === 1 && Array.isArray(value.blocks);
  } catch {
    return false;
  }
}

export function removeEditorDiagnostics(recipe) {
  if (!isEditorStory(recipe)) return recipe;
  let changed = false;
  const visit = (node) => {
    if (!node.children?.length) return node;
    if (isEditorJsonPanel(node)) {
      changed = true;
      return null;
    }
    const children = node.children.map(visit).filter(Boolean);
    const bottom = (items) =>
      Math.max(
        0,
        ...items.map(
          (child) => (child.y ?? 0) + (child.height ?? child.lineHeight ?? 0),
        ),
      );
    const trimmed =
      children.length !== node.children.length ||
      children.some((child, i) => child !== node.children[i]);
    if (!trimmed) return node;
    const previousBottom = bottom(node.children);
    const nextBottom = bottom(children);
    // Keep the existing bottom inset on fixed frames whose size follows their children.
    const inset = node.height === undefined ? -1 : node.height - previousBottom;
    const height =
      inset >= -1 && inset <= 64 && nextBottom < previousBottom
        ? Math.max(1, nextBottom + Math.max(0, inset))
        : node.height;
    return { ...node, children, height };
  };
  const variants = recipe.variants.map((variant) => ({
    ...variant,
    root: visit(variant.root),
  }));
  return changed ? { ...recipe, compositionPolicy: 1, variants } : recipe;
}
