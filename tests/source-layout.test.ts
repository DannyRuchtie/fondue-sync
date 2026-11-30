import test from "node:test";
import assert from "node:assert/strict";
import {
  planSourceLayout,
  type SourceLayoutRow,
} from "../src/source-layout.mjs";

test("category shelves compact 215 source pairs without touching original sizes or local nodes", () => {
  const rows: SourceLayoutRow[] = [];
  for (let i = 0; i < 215; i++) {
    const category = ["Buttons", "Content", "Inputs", "Layout", "Overlays"][
      i % 5
    ];
    rows.push({
      id: `master-${i}`,
      name: `${category}/Component ${i}`,
      key: `recipe:${i}`,
      x: 0,
      y: i * 1800,
      w: 500 + (i % 4) * 500,
      h: 600,
    });
    rows.push({
      id: `guide-${i}`,
      name: "usage",
      key: `guide:${i}`,
      x: 0,
      y: i * 1800 + 620,
      w: 700,
      h: 400,
    });
  }
  rows.push({
    id: "local",
    name: "Local notes",
    key: null,
    x: 0,
    y: 0,
    w: 500,
    h: 100,
  });
  const plan = planSourceLayout(rows);
  assert.equal(plan.moves.length, 430);
  assert.equal(plan.pairs, 215);
  assert.ok(plan.width <= 16000);
  assert.ok(plan.height < 50000);
  assert.ok(!plan.moves.some((row) => row.id === "local"));
  for (const move of plan.moves) {
    assert.ok(move.nextY > 100);
    if (move.id.startsWith("master-")) {
      const guide = plan.moves.find(
        (row) => row.id === move.id.replace("master-", "guide-"),
      )!;
      assert.equal(guide.nextY, move.nextY);
      assert.ok(guide.nextX >= move.nextX + move.w);
    }
    for (const other of plan.moves)
      if (move.id !== other.id)
        assert.ok(
          move.nextX + move.w <= other.nextX ||
            other.nextX + other.w <= move.nextX ||
            move.nextY + move.h <= other.nextY ||
            other.nextY + other.h <= move.nextY,
          `overlap ${move.id}, ${other.id}`,
        );
  }
  const repeat = planSourceLayout(
    rows.map((row) => {
      const move = plan.moves.find((move) => move.id === row.id);
      return move ? { ...row, x: move.nextX, y: move.nextY } : row;
    }),
  );
  assert.deepEqual(
    repeat.moves.map((row) => [row.id, row.nextX, row.nextY]),
    plan.moves.map((row) => [row.id, row.nextX, row.nextY]),
  );
});
