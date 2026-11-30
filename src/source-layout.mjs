/** Arrange exact source component/guide pairs in category-grouped shelves.
 * This is page presentation only: never resize, reparent, or replace a source node. */
export function planSourceLayout(rows, targetWidth = 16000) {
  const gap = 160,
    pairGap = 80,
    categoryGap = 480;
  const owned = rows.filter((row) => row.key);
  const others = rows.filter((row) => !row.key);
  const pairs = new Map();
  for (const row of owned) {
    const key = row.key.startsWith("guide:")
      ? "recipe:" + row.key.slice(6)
      : row.key;
    let pair = pairs.get(key);
    if (!pair) {
      pair = { key };
      pairs.set(key, pair);
    }
    if (row.key.startsWith("guide:")) pair.guide = row;
    else pair.master = row;
  }
  const tiles = [...pairs.values()]
    .map((pair) => {
      const name = (pair.master ?? pair.guide).name;
      const category = name.includes("/") ? name.split("/")[0] : "Other";
      const width =
        (pair.master?.w ?? 0) +
        (pair.guide?.w ?? 0) +
        (pair.master && pair.guide ? pairGap : 0);
      const height = Math.max(pair.master?.h ?? 0, pair.guide?.h ?? 0);
      return { ...pair, name, category, width, height };
    })
    .sort(
      (a, b) =>
        a.category.localeCompare(b.category, "en") ||
        a.name.localeCompare(b.name, "en", { numeric: true }) ||
        a.key.localeCompare(b.key, "en"),
    );
  const widthLimit = Math.max(targetWidth, ...tiles.map((tile) => tile.width));
  let x = 0,
    y = Math.max(
      0,
      ...others
        .filter((row) => row.x < widthLimit && row.x + row.w > 0)
        .map((row) => row.y + row.h + gap),
    ),
    rowHeight = 0,
    category;
  const moves = [];
  for (const tile of tiles) {
    const nextCategory = category !== undefined && category !== tile.category;
    if (x && (nextCategory || x + tile.width > widthLimit)) {
      y += rowHeight + (nextCategory ? categoryGap : gap);
      x = 0;
      rowHeight = 0;
    }
    category = tile.category;
    if (tile.master) moves.push({ ...tile.master, nextX: x, nextY: y });
    if (tile.guide)
      moves.push({
        ...tile.guide,
        nextX: x + (tile.master ? tile.master.w + pairGap : 0),
        nextY: y,
      });
    x += tile.width + gap;
    rowHeight = Math.max(rowHeight, tile.height);
  }
  return {
    moves,
    width: Math.max(0, ...moves.map((row) => row.nextX + row.w)),
    height: Math.max(0, ...moves.map((row) => row.nextY + row.h)),
    pairs: tiles.length,
  };
}
