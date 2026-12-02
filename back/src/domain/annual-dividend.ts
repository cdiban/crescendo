import { oneYearBefore } from './dates.ts';
import { Decimal } from './decimal.ts';
import { perSharePayments, type DpsDividend } from './dividend-per-share.ts';
import { quantityAt } from './positions.ts';
import type { SplitEvent } from './split.ts';

// Fase 7 — dividendo anual calculado (convención v0.8): promedio de hasta 3 ventanas de 12 meses que el
// usuario tuvo completas en cartera. Moneda del instrumento, bruto, acciones actuales.

const WINDOWS = 3;
const SCALE = 10;
const CHILE = 'XSGO';

type HistoryTrade = Parameters<typeof quantityAt>[0][number];

/** Tipos que cuentan (v0.8). XSGO: los OTHER de 2025 son los importados sin clasificar. */
export function countsForAnnualDividend(d: Pick<DpsDividend, 'kind' | 'paymentDate'>, marketCode: string): boolean {
  if (marketCode === CHILE) return d.kind === 'PROVISIONAL' || d.kind === 'FINAL' || (d.kind === 'OTHER' && d.paymentDate.startsWith('2025-'));
  return d.kind === 'REGULAR' || d.kind === 'OTHER';
}

const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Cantidad al cierre > 0 todos los días de (start, end]. Sólo cambia en fechas de operaciones (un split no la deja en 0). */
function heldThroughout(trades: readonly HistoryTrade[], splits: readonly SplitEvent[], start: string, end: string): boolean {
  const first = nextDay(start);
  const checks = [first, ...trades.map((t) => t.tradeDate).filter((date) => date > first && date <= end)];
  return checks.every((date) => quantityAt(trades, date, splits).isPositive());
}

/**
 * Dividendo anual por acción calculado para un usuario e instrumento. `dividends` son los del usuario (PAID o
 * ANNOUNCED, todas sus cuentas) y `trades` sus operaciones del instrumento. Se filtra por tipo y fecha **antes**
 * de agrupar por fecha de pago (perSharePayments toma el tipo del primero de cada grupo).
 * `perShare` null = ninguna ventana completa.
 */
export function annualDividendFromHistory(input: {
  dividends: readonly DpsDividend[];
  trades: readonly HistoryTrade[];
  splits: readonly SplitEvent[];
  marketCode: string;
  today: string;
}): { perShare: Decimal | null; windows: number } {
  const { trades, splits, today } = input;
  const eligible = input.dividends.filter((d) => d.paymentDate <= today && countsForAnnualDividend(d, input.marketCode));
  const { payments } = perSharePayments(eligible, (date) => quantityAt(trades, date, splits), [], splits);

  const totals: Decimal[] = [];
  let end = today;
  for (let i = 0; i < WINDOWS; i++) {
    const start = oneYearBefore(end);
    if (heldThroughout(trades, splits, start, end)) {
      totals.push(Decimal.sum(payments.filter((p) => p.paymentDate > start && p.paymentDate <= end).map((p) => p.perShare)));
    }
    end = start;
  }
  if (totals.length === 0) return { perShare: null, windows: 0 };
  return { perShare: Decimal.sum(totals).div(Decimal.fromInt(totals.length), SCALE), windows: totals.length };
}
