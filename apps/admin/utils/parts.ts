export interface PartRow {
  title: string;
  priceRub: number | string;
  units: number | string;
}

export function partsSumKop(rows: PartRow[]): number {
  return rows.reduce((sum, row) => sum + rubToKop(Number(row.priceRub) || 0), 0);
}

export function partsMatch(rows: PartRow[], totalRub: number | string): boolean {
  const totalKop = rubToKop(Number(totalRub) || 0);
  return (
    rows.length > 0 &&
    totalKop > 0 &&
    rows.every((row) => row.title.trim().length > 0 && (Number(row.priceRub) || 0) > 0 && Number.isInteger(Number(row.units)) && Number(row.units) >= 1) &&
    partsSumKop(rows) === totalKop
  );
}
