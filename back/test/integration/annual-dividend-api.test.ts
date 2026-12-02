import { after, before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { expectStatus, seedFlatUsd, startApi, type Api, type ApiHarness } from '../support/api-client.ts';

// Fase 7 — dividendo anual calculado (contrato v0.8.0). Postgres real; el API usa el reloj del sistema.
let h: ApiHarness;
let ana: Api;
let beto: Api;
let anaAcc: { id: string };
let betoAcc: { id: string };
let xyz: { id: string };

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
/** Día 15 de `n` meses antes de hoy (n < 0 = futuro). Lejos de los bordes de ventana. */
const monthsAgo = (n: number) => {
  const date = new Date(Date.UTC(Number(TODAY.slice(0, 4)), Number(TODAY.slice(5, 7)) - 1 - n, 15));
  return date.toISOString().slice(0, 10);
};

const post = async (api: Api, path: string, body: unknown, status = 201) => expectStatus(await api.post(path, body), status);
const trade = (api: Api, accountId: string, instrumentId: string, side: 'BUY' | 'SELL', tradeDate: string, quantity: string) =>
  post(api, '/trades', { accountId, instrumentId, side, tradeDate, quantity, price: '100' });
const dividend = (status: 'PAID' | 'ANNOUNCED', kind: string, paymentDate: string, grossAmount: string) =>
  post(ana, '/dividends', { accountId: anaAcc.id, instrumentId: xyz.id, status, kind, paymentDate, grossAmount });
const annual = (i: Record<string, unknown>) => [i.annualDividendPerShare, i.effectiveAnnualDividendPerShare, i.annualDividendSource, i.annualDividendNeedsManual];
const getInstrument = async (api: Api, id: string) => expectStatus(await api.get(`/instruments/${id}`), 200);
const listed = async (api: Api, id: string) =>
  (await expectStatus(await api.get('/instruments?q=XYZ'), 200)).items.find((i: { id: string }) => i.id === id);
const positionOf = async (api: Api, id: string) =>
  (await expectStatus(await api.get('/positions?reportingCurrency=USD'), 200)).items.find((p: { instrumentId: string }) => p.instrumentId === id);

before(async () => {
  h = await startApi();
});
after(() => h.close());
beforeEach(async () => {
  await h.reset();
  await seedFlatUsd(h);
  ana = await h.as('ana@example.com');
  beto = await h.as('beto@example.com');
  anaAcc = await post(ana, '/accounts', { name: 'IB', broker: 'IB', baseCurrency: 'USD' });
  betoAcc = await post(beto, '/accounts', { name: 'IB', broker: 'IB', baseCurrency: 'USD' });
  xyz = await post(ana, '/instruments', { symbol: 'XYZ', marketCode: 'US', name: 'XYZ', type: 'STOCK' });

  // Ana: 10 acciones hace 40 meses → W1, W2 y W3 completas.
  await trade(ana, anaAcc.id, xyz.id, 'BUY', monthsAgo(40), '10');
  await dividend('PAID', 'REGULAR', monthsAgo(30), '10'); // W3: 1
  await dividend('PAID', 'REGULAR', monthsAgo(18), '20'); // W2: 2
  await dividend('PAID', 'REGULAR', monthsAgo(6), '20'); // W1: 2
  await dividend('ANNOUNCED', 'REGULAR', monthsAgo(1), '10'); // W1: +1 (fecha pasada, cuenta)
  await dividend('ANNOUNCED', 'REGULAR', monthsAgo(-1), '100'); // futuro: no cuenta
  await dividend('PAID', 'SPECIAL', monthsAgo(4), '100'); // SPECIAL: no cuenta
  // Beto: 5 acciones hace 6 meses → ninguna ventana completa.
  await trade(beto, betoAcc.id, xyz.id, 'BUY', monthsAgo(6), '5');
});

describe('GET /instruments (v0.8): calculado y alerta por usuario', () => {
  test('dos usuarios: cada uno ve su calculado y su alerta (lista y detalle)', async () => {
    // Ana: (1 + 2 + 3) / 3 = 2.
    assert.deepEqual(annual(await listed(ana, xyz.id)), [null, '2', 'CALCULATED', false]);
    assert.deepEqual(annual(await getInstrument(ana, xyz.id)), [null, '2', 'CALCULATED', false]);
    assert.deepEqual(annual(await listed(beto, xyz.id)), [null, null, null, true]);
    assert.deepEqual(annual(await getInstrument(beto, xyz.id)), [null, null, null, true]);
  });

  test('manual manda y la alerta sigue si no se puede calcular; PATCH null lo borra y pasa a CALCULATED', async () => {
    const patched = await expectStatus(await ana.patch(`/instruments/${xyz.id}`, { annualDividendPerShare: '5' }), 200);
    assert.deepEqual(annual(patched), ['5', '5', 'MANUAL', false]);
    assert.deepEqual(annual(await getInstrument(beto, xyz.id)), ['5', '5', 'MANUAL', true]);

    const cleared = await expectStatus(await ana.patch(`/instruments/${xyz.id}`, { annualDividendPerShare: null }), 200);
    assert.deepEqual(annual(cleared), [null, '2', 'CALCULATED', false]);
    assert.deepEqual(annual(await getInstrument(beto, xyz.id)), [null, null, null, true]);
  });

  test('POST /instruments y PUT /prices devuelven los campos v0.8; una posición cerrada nunca alerta', async () => {
    const abc = await post(beto, '/instruments', { symbol: 'ABC', marketCode: 'US', name: 'ABC', type: 'STOCK' });
    assert.deepEqual(annual(abc), [null, null, null, false]);
    await trade(beto, betoAcc.id, abc.id, 'BUY', monthsAgo(6), '5');
    await trade(beto, betoAcc.id, abc.id, 'SELL', monthsAgo(3), '5');
    assert.deepEqual(annual(await getInstrument(beto, abc.id)), [null, null, null, false]);
    const priced = await expectStatus(await beto.put(`/instruments/${xyz.id}/prices`, { date: monthsAgo(1), price: '120' }), 200);
    assert.deepEqual(annual(priced), [null, null, null, true]);
  });
});

describe('GET /positions y resumen (v0.8): usan el valor vigente', () => {
  test('sin manual usa el calculado; con manual, el manual; sin ninguno, null', async () => {
    let p = await positionOf(ana, xyz.id);
    assert.deepEqual([p.annualDividendPerShare, p.expectedAnnualIncomeGross], ['2', '20']);
    let summary = await expectStatus(await ana.get('/portfolio/summary?reportingCurrency=USD'), 200);
    assert.equal(summary.dividends.expectedAnnualGross, '20');
    const b = await positionOf(beto, xyz.id);
    assert.deepEqual([b.annualDividendPerShare, b.expectedAnnualIncomeGross], [null, null]);

    await expectStatus(await ana.patch(`/instruments/${xyz.id}`, { annualDividendPerShare: '3' }), 200);
    p = await positionOf(ana, xyz.id);
    assert.deepEqual([p.annualDividendPerShare, p.expectedAnnualIncomeGross], ['3', '30']);
    summary = await expectStatus(await ana.get('/portfolio/summary?reportingCurrency=USD'), 200);
    assert.equal(summary.dividends.expectedAnnualGross, '30');
    assert.equal((await positionOf(beto, xyz.id)).annualDividendPerShare, '3');
  });
});
