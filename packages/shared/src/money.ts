export function rubToKop(rub: number): number {
  return Math.round(rub * 100);
}

export function kopToValue(kop: number): string {
  return (kop / 100).toFixed(2);
}

export function valueToKop(value: string | number): number {
  const parsed = typeof value === "number" ? value : Number(String(value).replace(",", "."));
  if (!Number.isFinite(parsed)) return Number.NaN;
  return Math.round(parsed * 100);
}

export function formatRub(kop: number): string {
  const rub = kop / 100;
  const whole = Math.trunc(rub);
  const grouped = String(Math.abs(whole)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const fraction = Math.round(Math.abs(rub - whole) * 100);
  return `${whole < 0 ? "-" : ""}${grouped}${fraction ? `,${String(fraction).padStart(2, "0")}` : ""} ₽`;
}

export function sumKop(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
