export type SourceLayoutRow = {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  key: string | null;
};
export type SourceLayoutMove = SourceLayoutRow & {
  nextX: number;
  nextY: number;
};
export function planSourceLayout(
  rows: SourceLayoutRow[],
  targetWidth?: number,
): { moves: SourceLayoutMove[]; width: number; height: number; pairs: number };
