import { annualDividendFromHistory } from '../../domain/annual-dividend.ts';
import type { Decimal } from '../../domain/decimal.ts';
import type { Instrument } from '../../domain/instrument.ts';
import { quantityAt } from '../../domain/positions.ts';
import type { Repositories } from '../ports/repositories.ts';

export type AnnualDividendSource = 'MANUAL' | 'CALCULATED';

/** Dividendo anual por acción vigente de un instrumento para un usuario (v0.8). */
export type AnnualDividend = {
  effective: Decimal | null;
  source: AnnualDividendSource | null;
  /** Posición abierta hoy y sin ninguna ventana completa, haya o no manual. */
  needsManual: boolean;
};

/**
 * Carga una vez la historia del usuario y entrega, por instrumento, `manual ?? calculado ?? null`, su origen y
 * la alerta. El manual es global; el calculado y la alerta, del usuario.
 */
export async function annualDividendsOf(r: Repositories, userId: string, today: string): Promise<(instrument: Instrument) => AnnualDividend> {
  const [trades, dividends] = await Promise.all([r.trades.listByUser(userId), r.dividends.listByUser(userId, { to: today })]);
  const splits = await r.splits.listByInstruments([...new Set(trades.map((t) => t.instrumentId))]);
  const memo = new Map<string, AnnualDividend>();

  return (instrument) => {
    const cached = memo.get(instrument.id);
    if (cached) return cached;
    const own = trades.filter((t) => t.instrumentId === instrument.id);
    const ownSplits = splits.filter((s) => s.instrumentId === instrument.id);
    const calculated = annualDividendFromHistory({
      dividends: dividends.filter((d) => d.instrumentId === instrument.id),
      trades: own,
      splits: ownSplits,
      marketCode: instrument.marketCode,
      today,
    }).perShare;
    const manual = instrument.annualDividendPerShare;
    const result: AnnualDividend = {
      effective: manual ?? calculated,
      source: manual !== null ? 'MANUAL' : calculated !== null ? 'CALCULATED' : null,
      needsManual: calculated === null && quantityAt(own, today, ownSplits).isPositive(),
    };
    memo.set(instrument.id, result);
    return result;
  };
}
