import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Decimal } from '../../../src/domain/decimal.ts';
import type { DividendKind } from '../../../src/domain/dividend.ts';
import { annualDividendFromHistory } from '../../../src/domain/annual-dividend.ts';

// Fase 7 — dividendo anual calculado (contrato v0.8.0, convención v0.8).
// Ventanas con hoy = 2026-12-02: W1 = (2025-12-02, 2026-12-02], W2 = (2024-12-02, 2025-12-02], W3 = (2023-12-02, 2024-12-02].
const d = Decimal.parse;
const TODAY = '2026-12-02';
type Trade = { side: 'BUY' | 'SELL'; tradeDate: string; quantity: Decimal };
type Split = { instrumentId: string; effectiveDate: string; numerator: number; denominator: number };
const buy = (tradeDate: string, quantity = '10'): Trade => ({ side: 'BUY', tradeDate, quantity: d(quantity) });
const sell = (tradeDate: string, quantity = '10'): Trade => ({ side: 'SELL', tradeDate, quantity: d(quantity) });
const div = (paymentDate: string, gross: string, kind: DividendKind = 'REGULAR') => ({
  accountId: 'a', paymentDate, exDate: null, kind, grossAmount: d(gross), perShare: null,
});

function annual(input: { trades: Trade[]; dividends: ReturnType<typeof div>[]; marketCode?: string; splits?: Split[] }) {
  const r = annualDividendFromHistory({ marketCode: 'US', splits: [], today: TODAY, ...input });
  return [r.perShare?.toString() ?? null, r.windows];
}

describe('annualDividendFromHistory: ventanas completas', () => {
  test('3 ventanas completas → promedio de las 3 (un pago anterior a W3 no cuenta)', () => {
    const dividends = [div('2023-06-15', '100'), div('2024-03-15', '10'), div('2025-03-15', '20'), div('2026-03-15', '30')];
    assert.deepEqual(annual({ trades: [buy('2023-01-10')], dividends }), ['2', 3]);
  });

  test('14 meses en cartera → sólo W1', () => {
    const dividends = [div('2025-11-15', '50'), div('2026-03-15', '10'), div('2026-09-15', '10')];
    assert.deepEqual(annual({ trades: [buy('2025-10-01')], dividends }), ['2', 1]);
  });

  test('11 meses → null', () => {
    assert.deepEqual(annual({ trades: [buy('2026-01-02')], dividends: [div('2026-03-15', '10')] }), [null, 0]);
  });

  test('sin operaciones → null', () => {
    assert.deepEqual(annual({ trades: [], dividends: [] }), [null, 0]);
  });

  test('vendió todo y recompró hace 8 meses: W1 incompleta; se usan W2 (y W3) si están completas; si no, null', () => {
    const dividends = [div('2024-03-15', '10'), div('2025-03-15', '30'), div('2026-06-15', '100')];
    const roundTrip = (first: string) => [buy(first), sell('2026-03-01'), buy('2026-04-01')];
    assert.deepEqual(annual({ trades: roundTrip('2023-01-10'), dividends }), ['2', 2]);
    assert.deepEqual(annual({ trades: roundTrip('2024-06-01'), dividends }), ['3', 1]);
    assert.deepEqual(annual({ trades: roundTrip('2025-06-01'), dividends }), [null, 0]);
  });

  test('vender todo y recomprar el mismo día no interrumpe; quedar en 0 un día sí', () => {
    const dividends = [div('2026-03-15', '10')];
    assert.deepEqual(annual({ trades: [buy('2025-10-01'), sell('2026-02-01'), buy('2026-02-01')], dividends }), ['1', 1]);
    assert.deepEqual(annual({ trades: [buy('2025-10-01'), sell('2026-02-01'), buy('2026-02-02')], dividends }), [null, 0]);
  });
});

describe('annualDividendFromHistory: tipos por mercado', () => {
  test('XSGO: provisorio y definitivo cuentan; ADDITIONAL no, aunque se pague el mismo día que un FINAL (y vaya primero)', () => {
    const dividends = [div('2026-01-15', '10', 'PROVISIONAL'), div('2026-05-15', '1000', 'ADDITIONAL'), div('2026-05-15', '20', 'FINAL')];
    assert.deepEqual(annual({ trades: [buy('2025-10-01')], dividends, marketCode: 'XSGO' }), ['3', 1]);
  });

  test('XSGO: OTHER cuenta sólo si se pagó en 2025 (por año de pago, no por ventana)', () => {
    const dividends = [
      div('2025-05-15', '40', 'OTHER'), // W2, 2025 → cuenta
      div('2025-12-20', '10', 'OTHER'), // W1, 2025 → cuenta
      div('2026-04-15', '20', 'FINAL'), // W1
      div('2026-05-15', '40', 'OTHER'), // W1, 2026 → no cuenta
    ];
    // W1 = 1 + 2 = 3; W2 = 4 → 3.5
    assert.deepEqual(annual({ trades: [buy('2024-06-01')], dividends, marketCode: 'XSGO' }), ['3.5', 2]);
  });

  test('fuera de Chile: REGULAR y OTHER cuentan; SPECIAL, PROVISIONAL y FINAL no', () => {
    const dividends = [
      div('2026-03-15', '10', 'REGULAR'),
      div('2026-06-15', '10', 'OTHER'),
      div('2026-09-15', '100', 'SPECIAL'),
      div('2026-10-15', '100', 'FINAL'),
    ];
    assert.deepEqual(annual({ trades: [buy('2025-10-01')], dividends }), ['2', 1]);
  });
});

describe('annualDividendFromHistory: fechas, ceros y splits', () => {
  test('cuenta hasta hoy inclusive; con fecha de pago futura no cuenta', () => {
    const dividends = [div('2026-12-02', '10'), div('2026-12-15', '100')];
    assert.deepEqual(annual({ trades: [buy('2025-10-01')], dividends }), ['1', 1]);
  });

  test('una ventana completa sin pagos cuenta como 0', () => {
    assert.deepEqual(annual({ trades: [buy('2023-01-10')], dividends: [div('2026-03-15', '30')] }), ['1', 3]);
    assert.deepEqual(annual({ trades: [buy('2023-01-10')], dividends: [] }), ['0', 3]);
  });

  test('split 2:1 dentro de W1: normaliza el DPA a acciones actuales y no rompe la continuidad', () => {
    // 10 acciones; 2:1 el 2026-06-01 → 20. Pago antes: 10 / 10 = 1 → 0.5 actual. Pago después: 10 / 20 = 0.5.
    const dividends = [div('2026-03-15', '10'), div('2026-09-15', '10')];
    const splits = [{ instrumentId: 'i', effectiveDate: '2026-06-01', numerator: 2, denominator: 1 }];
    assert.deepEqual(annual({ trades: [buy('2025-06-01')], dividends, splits }), ['1', 1]);
  });

  test('promedio con 10 decimales', () => {
    const dividends = [div('2026-03-15', '10')];
    assert.deepEqual(annual({ trades: [buy('2023-01-10')], dividends }), ['0.3333333333', 3]);
  });
});
