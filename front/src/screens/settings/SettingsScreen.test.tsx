import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { SettingsScreen } from './SettingsScreen.tsx';
import { createApi } from '../../api/client.ts';
import { calls, mockFetch, problem, sentBody } from '../../test/http.ts';
import { BITO, ITAU, KO, ZESTY, accounts, instruments, markets, page } from '../../test/fixtures.ts';

const text = (el: HTMLElement) => (el.textContent ?? '').replace(/ /g, ' ');
function routes(extra: Parameters<typeof mockFetch>[0] = []) {
  return [
    { method: 'GET', path: '/api/v1/accounts', status: 200, body: { items: accounts } },
    { method: 'GET', path: '/api/v1/markets', status: 200, body: { items: markets } },
    { method: 'GET', path: '/api/v1/instruments', status: 200, body: page(instruments) },
    ...extra,
  ];
}
const rowOf = (region: string, pattern: RegExp) => {
  const row = within(screen.getByRole('region', { name: region })).getAllByRole('row').find((r) => pattern.test(text(r)));
  if (!row) throw new Error(`sin fila ${pattern}`);
  return row;
};
const lastBody = (fetchMock: ReturnType<typeof mockFetch>, call: string) => sentBody(fetchMock, calls(fetchMock).lastIndexOf(call));

describe('SettingsScreen — cuentas', () => {
  it('lista cuentas con su estado', async () => {
    mockFetch(routes());
    render(<SettingsScreen api={createApi()} />);
    await screen.findByRole('region', { name: 'Lista de cuentas' });
    expect(text(rowOf('Lista de cuentas', /Itaú/))).toMatch(/^ItaúItaúCLPActiva/);
    expect(text(rowOf('Lista de cuentas', /Zesty/))).toMatch(/Archivada/);
  });

  it('crea una cuenta y muestra CONFLICT si el nombre existe', async () => {
    const fetchMock = mockFetch(routes([
      { method: 'POST', path: '/api/v1/accounts', ...problem(409, 'CONFLICT') },
      { method: 'POST', path: '/api/v1/accounts', status: 201, body: accounts[0] },
    ]));
    render(<SettingsScreen api={createApi()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Nueva cuenta' }));
    const form = within(await screen.findByRole('form', { name: 'Nueva cuenta' }));

    fireEvent.change(form.getByLabelText('Nombre'), { target: { value: 'Revolut' } });
    fireEvent.change(form.getByLabelText('Broker'), { target: { value: 'Revolut' } });
    fireEvent.change(form.getByLabelText('Moneda base'), { target: { value: 'EUR' } });
    fireEvent.click(form.getByRole('button', { name: 'Crear cuenta' }));
    expect((await form.findByRole('alert')).textContent).toMatch(/Ya existe/);

    fireEvent.click(form.getByRole('button', { name: 'Crear cuenta' }));
    await vi.waitFor(() => expect(form.queryByRole('alert')).toBeNull());
    expect(lastBody(fetchMock, 'POST /api/v1/accounts')).toEqual({ name: 'Revolut', broker: 'Revolut', baseCurrency: 'EUR' });
  });

  it('renombra y archiva/reactiva con confirmación', async () => {
    const fetchMock = mockFetch(routes([
      { method: 'PATCH', path: `/api/v1/accounts/${ITAU}`, status: 200, body: accounts[1] },
      { method: 'PATCH', path: `/api/v1/accounts/${ZESTY}`, status: 200, body: accounts[2] },
    ]));
    render(<SettingsScreen api={createApi()} />);
    await screen.findByRole('region', { name: 'Lista de cuentas' });

    fireEvent.click(within(rowOf('Lista de cuentas', /^Itaú/)).getByRole('button', { name: 'Renombrar' }));
    let dialog = within(await screen.findByRole('dialog', { name: 'Renombrar cuenta' }));
    fireEvent.change(dialog.getByLabelText('Nombre'), { target: { value: 'Itaú Corredores' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar' }));
    await vi.waitFor(() => expect(calls(fetchMock)).toContain(`PATCH /api/v1/accounts/${ITAU}`));
    expect(lastBody(fetchMock, `PATCH /api/v1/accounts/${ITAU}`)).toEqual({ name: 'Itaú Corredores' });
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(within(rowOf('Lista de cuentas', /^Itaú/)).getByRole('button', { name: 'Archivar' }));
    dialog = within(await screen.findByRole('alertdialog', { name: 'Archivar Itaú' }));
    expect(text(screen.getByRole('alertdialog'))).toMatch(/no aceptará nuevas/);
    fireEvent.click(dialog.getByRole('button', { name: 'Archivar' }));
    await vi.waitFor(() => expect(lastBody(fetchMock, `PATCH /api/v1/accounts/${ITAU}`)).toEqual({ archived: true }));
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    fireEvent.click(within(rowOf('Lista de cuentas', /^Zesty/)).getByRole('button', { name: 'Reactivar' }));
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Reactivar Zesty' })).getByRole('button', { name: 'Reactivar' }));
    await vi.waitFor(() => expect(lastBody(fetchMock, `PATCH /api/v1/accounts/${ZESTY}`)).toEqual({ archived: false }));
  });
});

describe('SettingsScreen — instrumentos', () => {
  it('lista instrumentos con la retención efectiva y su origen; busca por texto', async () => {
    const fetchMock = mockFetch(routes());
    render(<SettingsScreen api={createApi()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Instrumentos' }));
    await screen.findByRole('region', { name: 'Lista de instrumentos' });

    expect(calls(fetchMock)).toContain('GET /api/v1/instruments?limit=100&offset=0');
    expect(text(rowOf('Lista de instrumentos', /^KO/))).toMatch(
      /^KOUSCoca-ColaAcciónUSDConsumer \/ BeveragesKOUS\$68,2003-10-2026 · Proveedor15% \(mercado\)US\$2,04ManualEditarRegistrar precioSplits$/,
    );
    expect(text(rowOf('Lista de instrumentos', /^BITO/))).toBe('BITOUSBITOETFUSD—BITO-X(personalizado)—30%—EditarRegistrar precioSplits');

    fireEvent.change(screen.getByLabelText('Buscar instrumento'), { target: { value: 'ko' } });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));
    await vi.waitFor(() => expect(calls(fetchMock)).toContain('GET /api/v1/instruments?q=ko&limit=100&offset=0'));
  });

  it('edita sector, industria, retención (vacía = la del mercado) y dividendo anual', async () => {
    const fetchMock = mockFetch(routes([{ method: 'PATCH', path: `/api/v1/instruments/${BITO}`, status: 200, body: instruments[2] }]));
    render(<SettingsScreen api={createApi()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Instrumentos' }));
    await screen.findByRole('region', { name: 'Lista de instrumentos' });

    fireEvent.click(within(rowOf('Lista de instrumentos', /^BITO/)).getByRole('button', { name: 'Editar' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Editar BITO' }));
    expect((dialog.getByLabelText(/Retención/) as HTMLInputElement).value).toBe('30');
    fireEvent.change(dialog.getByLabelText('Sector'), { target: { value: 'Crypto' } });
    fireEvent.change(dialog.getByLabelText('Industria'), { target: { value: '' } });
    fireEvent.change(dialog.getByLabelText(/Retención/), { target: { value: '' } });
    fireEvent.change(dialog.getByLabelText(/Dividendo anual/), { target: { value: '1,2' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar' }));

    await vi.waitFor(() => expect(calls(fetchMock)).toContain(`PATCH /api/v1/instruments/${BITO}`));
    expect(lastBody(fetchMock, `PATCH /api/v1/instruments/${BITO}`)).toEqual({
      name: 'BITO', type: 'ETF', sector: 'Crypto', industry: null, withholdingRate: null, annualDividendPerShare: '1.2', priceSymbol: 'BITO-X',
    });
    void KO;
  });

  it('edita el símbolo del proveedor; vacío vuelve al derivado (null)', async () => {
    const fetchMock = mockFetch(routes([{ method: 'PATCH', path: `/api/v1/instruments/${BITO}`, status: 200, body: instruments[2] }]));
    render(<SettingsScreen api={createApi()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Instrumentos' }));
    await screen.findByRole('region', { name: 'Lista de instrumentos' });

    fireEvent.click(within(rowOf('Lista de instrumentos', /^BITO/)).getByRole('button', { name: 'Editar' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Editar BITO' }));
    const field = dialog.getByLabelText('Símbolo en el proveedor') as HTMLInputElement;
    expect(field.value).toBe('BITO-X');
    fireEvent.change(field, { target: { value: '  ' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar' }));

    await vi.waitFor(() => expect(calls(fetchMock)).toContain(`PATCH /api/v1/instruments/${BITO}`));
    expect(lastBody(fetchMock, `PATCH /api/v1/instruments/${BITO}`)).toMatchObject({ priceSymbol: null });
  });

  it('dividendo anual (v0.8): sólo el vigente con su origen, "—" sin valor y aviso cuando falta el manual', async () => {
    const items: typeof instruments = [
      { ...instruments[0]!, annualDividendNeedsManual: true }, // manual y aun así alerta
      { ...instruments[1]!, annualDividendPerShare: null, effectiveAnnualDividendPerShare: '1.95', annualDividendSource: 'CALCULATED' },
      { ...instruments[2]!, annualDividendNeedsManual: true }, // sin manual ni calculado
    ];
    mockFetch([routes()[0]!, routes()[1]!, { method: 'GET', path: '/api/v1/instruments', status: 200, body: page(items) }]);
    render(<SettingsScreen api={createApi()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Instrumentos' }));
    await screen.findByRole('region', { name: 'Lista de instrumentos' });
    const warning = 'Ingresar a mano';

    const peh = text(rowOf('Lista de instrumentos', /^PEHUENCHE/));
    expect(peh).toMatch(/266.*Manual.*Ingresar a mano/);
    expect(peh).not.toMatch(/Calculado/);

    const ko = text(rowOf('Lista de instrumentos', /^KO/));
    expect(ko).toMatch(/1,95.*Calculado/);
    expect(ko).not.toMatch(/Manual|2,04/);
    expect(ko).not.toContain(warning);

    const bito = within(rowOf('Lista de instrumentos', /^BITO/));
    const cell = bito.getAllByRole('cell').find((c) => text(c).includes(warning))!;
    expect(text(cell)).toBe('—Ingresar a mano');
  });

  it('el aviso "Ingresar a mano" explica el motivo completo en una ayuda accesible por teclado', async () => {
    const items: typeof instruments = [{ ...instruments[2]!, annualDividendNeedsManual: true }];
    mockFetch([routes()[0]!, routes()[1]!, { method: 'GET', path: '/api/v1/instruments', status: 200, body: page(items) }]);
    render(<SettingsScreen api={createApi()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Instrumentos' }));
    await screen.findByRole('region', { name: 'Lista de instrumentos' });

    const help = within(rowOf('Lista de instrumentos', /^BITO/)).getByRole('button', { name: 'Cómo se calcula: dividendo anual' });
    help.focus();
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip.textContent).toBe(
      'Menos de 12 meses en cartera: no se puede calcular con el promedio de los últimos 3 años. Ingresa el dividendo anual a mano.',
    );
    expect(help.getAttribute('aria-describedby')).toBe(tooltip.id);
  });

  it('vaciar el dividendo anual manual envía null (vuelve al calculado)', async () => {
    const fetchMock = mockFetch(routes([{ method: 'PATCH', path: `/api/v1/instruments/${KO}`, status: 200, body: instruments[1] }]));
    render(<SettingsScreen api={createApi()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Instrumentos' }));
    await screen.findByRole('region', { name: 'Lista de instrumentos' });

    fireEvent.click(within(rowOf('Lista de instrumentos', /^KO/)).getByRole('button', { name: 'Editar' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Editar KO' }));
    const field = dialog.getByLabelText(/Dividendo anual/) as HTMLInputElement;
    expect(field.value).toBe('2.04');
    expect(field.getAttribute('aria-describedby') ?? '').not.toBe('');
    expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toBe('Vacío = se calcula con el promedio de los últimos 3 años cobrados');
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Guardar' }));

    await vi.waitFor(() => expect(calls(fetchMock)).toContain(`PATCH /api/v1/instruments/${KO}`));
    expect(lastBody(fetchMock, `PATCH /api/v1/instruments/${KO}`)).toMatchObject({ annualDividendPerShare: null });
  });

  it('registra un precio manual (global) con PUT y valida el monto', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-03T12:00:00'));
    try {
      const fetchMock = mockFetch(routes([{ method: 'PUT', path: `/api/v1/instruments/${KO}/prices`, status: 200, body: instruments[1] }]));
      render(<SettingsScreen api={createApi()} />);
      fireEvent.click(await screen.findByRole('tab', { name: 'Instrumentos' }));
      await screen.findByRole('region', { name: 'Lista de instrumentos' });

      fireEvent.click(within(rowOf('Lista de instrumentos', /^KO/)).getByRole('button', { name: 'Registrar precio' }));
      const dialog = await screen.findByRole('dialog', { name: 'Precio manual de KO' });
      expect(text(dialog)).toMatch(/global.*todos los usuarios/);
      const d = within(dialog);
      expect((d.getByLabelText('Fecha') as HTMLInputElement).value).toBe('2026-10-03');

      fireEvent.change(d.getByLabelText('Precio (USD)'), { target: { value: '0' } });
      fireEvent.click(d.getByRole('button', { name: 'Registrar precio' }));
      expect((await d.findByRole('alert')).textContent).toMatch(/mayor que 0/);
      expect(calls(fetchMock).some((c) => c.startsWith('PUT'))).toBe(false);

      fireEvent.change(d.getByLabelText('Precio (USD)'), { target: { value: '69,5' } });
      fireEvent.click(d.getByRole('button', { name: 'Registrar precio' }));
      await vi.waitFor(() => expect(calls(fetchMock)).toContain(`PUT /api/v1/instruments/${KO}/prices`));
      expect(lastBody(fetchMock, `PUT /api/v1/instruments/${KO}/prices`)).toEqual({ date: '2026-10-03', price: '69.5' });
      await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    } finally {
      vi.useRealTimers();
    }
  });

  it('crea un instrumento normalizando el símbolo y muestra CONFLICT si ya existe', async () => {
    const fetchMock = mockFetch(routes([
      { method: 'POST', path: '/api/v1/instruments', ...problem(409, 'CONFLICT') },
      { method: 'POST', path: '/api/v1/instruments', status: 201, body: instruments[1] },
    ]));
    render(<SettingsScreen api={createApi()} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Instrumentos' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Nuevo instrumento' }));
    const form = within(await screen.findByRole('form', { name: 'Nuevo instrumento' }));

    fireEvent.change(form.getByLabelText('Símbolo'), { target: { value: 'abbv' } });
    fireEvent.change(form.getByLabelText('Mercado'), { target: { value: 'US' } });
    fireEvent.change(form.getByLabelText('Nombre'), { target: { value: 'AbbVie' } });
    fireEvent.change(form.getByLabelText('Tipo'), { target: { value: 'STOCK' } });
    fireEvent.change(form.getByLabelText('Sector'), { target: { value: 'Health' } });
    fireEvent.click(form.getByRole('button', { name: 'Crear instrumento' }));
    expect((await form.findByRole('alert')).textContent).toMatch(/Ya existe/);

    fireEvent.click(form.getByRole('button', { name: 'Crear instrumento' }));
    await vi.waitFor(() => expect(form.queryByRole('alert')).toBeNull());
    expect(lastBody(fetchMock, 'POST /api/v1/instruments')).toEqual({
      symbol: 'ABBV', marketCode: 'US', name: 'AbbVie', type: 'STOCK', sector: 'Health', industry: null, withholdingRate: null, annualDividendPerShare: null,
    });
  });
});

describe('SettingsScreen — splits (v0.7)', () => {
  const SPLITS = `/api/v1/instruments/${KO}/splits`;
  const split = (id: string, effectiveDate: string, numerator: number, denominator: number) => ({
    id, instrumentId: KO, effectiveDate, numerator, denominator, createdAt: '2026-10-01T00:00:00Z',
  });
  const forward = split('s0000000-0000-4000-8000-000000000001', '2026-06-10', 2, 1);
  const reverse = split('s0000000-0000-4000-8000-000000000002', '2024-03-01', 1, 4);

  async function openSplits() {
    fireEvent.click(await screen.findByRole('tab', { name: 'Instrumentos' }));
    await screen.findByRole('region', { name: 'Lista de instrumentos' });
    fireEvent.click(within(rowOf('Lista de instrumentos', /^KO/)).getByRole('button', { name: 'Splits' }));
    const dialog = await screen.findByRole('dialog', { name: 'Splits de KO' });
    await within(dialog).findByText('10-06-2026');
    return dialog;
  }

  it('lista los splits, valida, muestra vista previa, 400/409/422 y al registrar recarga splits e instrumentos', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-03T12:00:00'));
    try {
      const fetchMock = mockFetch(routes([
        { method: 'GET', path: SPLITS, status: 200, body: { items: [forward, reverse] } },
        { method: 'POST', path: SPLITS, ...problem(400, 'VALIDATION_ERROR') },
        { method: 'POST', path: SPLITS, ...problem(409, 'CONFLICT') },
        { method: 'POST', path: SPLITS, ...problem(422, 'INSUFFICIENT_POSITION') },
        { method: 'POST', path: SPLITS, status: 201, body: split('s3', '2026-10-03', 1, 2) },
      ]));
      render(<SettingsScreen api={createApi()} />);
      const dialog = await openSplits();
      const d = within(dialog);
      expect(text(dialog)).toMatch(/todas las cuentas.*dividendo anual esperado/);
      const rows = within(d.getByRole('region', { name: 'Splits registrados de KO' })).getAllByRole('row').slice(1).map(text);
      expect(rows).toEqual(['10-06-20262 por 1SplitEliminar', '01-03-20241 por 4Reverse splitEliminar']);

      const date = d.getByLabelText('Fecha efectiva') as HTMLInputElement;
      expect(date.value).toBe('2026-10-03');
      expect(date.max).toBe('2026-10-03');
      const submit = () => fireEvent.click(d.getByRole('button', { name: 'Registrar split' }));
      const posts = () => calls(fetchMock).filter((c) => c === `POST ${SPLITS}`).length;

      fireEvent.change(d.getByLabelText('Acciones que recibes'), { target: { value: '2' } });
      fireEvent.change(d.getByLabelText('Acciones que tenías'), { target: { value: '2' } });
      submit();
      expect((await d.findByRole('alert')).textContent).toMatch(/distintos/);
      fireEvent.change(d.getByLabelText('Acciones que recibes'), { target: { value: '1' } });
      expect(text(dialog)).toMatch(/Reverse split: 100 acciones pasan a ser 50\./);
      fireEvent.change(date, { target: { value: '2026-10-04' } });
      submit();
      expect(d.getByRole('alert').textContent).toMatch(/no puede ser futura/);
      expect(posts()).toBe(0);

      fireEvent.change(date, { target: { value: '2026-10-03' } });
      submit();
      await vi.waitFor(() => expect(d.getByRole('alert').textContent).toMatch(/Revisa los datos/));
      submit();
      await vi.waitFor(() => expect(d.getByRole('alert').textContent).toMatch(/Ya hay un split de KO registrado en esa fecha/));
      submit();
      await vi.waitFor(() => expect(d.getByRole('alert').textContent).toMatch(/dejaría una posición negativa/));

      const instrumentLoads = calls(fetchMock).filter((c) => c.startsWith('GET /api/v1/instruments?')).length;
      submit();
      expect((await d.findByRole('status')).textContent).toMatch(/Split 1 por 2 registrado desde el 03-10-2026/);
      expect(lastBody(fetchMock, `POST ${SPLITS}`)).toEqual({ effectiveDate: '2026-10-03', numerator: 1, denominator: 2 });
      await vi.waitFor(() => expect(calls(fetchMock).filter((c) => c === `GET ${SPLITS}`)).toHaveLength(2));
      expect(calls(fetchMock).filter((c) => c.startsWith('GET /api/v1/instruments?')).length).toBe(instrumentLoads + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('elimina con confirmación; el 422 se muestra legible y el diálogo sigue abierto', async () => {
    const fetchMock = mockFetch(routes([
      { method: 'GET', path: SPLITS, status: 200, body: { items: [forward] } },
      { method: 'DELETE', path: `${SPLITS}/${forward.id}`, ...problem(422, 'INSUFFICIENT_POSITION') },
      { method: 'DELETE', path: `${SPLITS}/${forward.id}`, status: 204 },
    ]));
    render(<SettingsScreen api={createApi()} />);
    const dialog = await openSplits();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar split 2 por 1 del 10-06-2026' }));
    const confirm = within(await screen.findByRole('alertdialog', { name: 'Eliminar split 2 por 1 de KO' }));
    fireEvent.click(confirm.getByRole('button', { name: 'Eliminar' }));
    expect((await confirm.findByRole('alert')).textContent).toMatch(/Sin este split alguna posición quedaría negativa/);

    const instrumentLoads = calls(fetchMock).filter((c) => c.startsWith('GET /api/v1/instruments?')).length;
    fireEvent.click(confirm.getByRole('button', { name: 'Eliminar' }));
    await vi.waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(calls(fetchMock).filter((c) => c === `DELETE ${SPLITS}/${forward.id}`)).toHaveLength(2);
    await vi.waitFor(() => expect(calls(fetchMock).filter((c) => c === `GET ${SPLITS}`)).toHaveLength(2));
    expect(calls(fetchMock).filter((c) => c.startsWith('GET /api/v1/instruments?')).length).toBe(instrumentLoads + 1);
  });
});

describe('SettingsScreen — meta de ingreso pasivo', () => {
  const prefs = (goal: { amount: string; currency: 'CLP' | 'USD' | 'EUR' } | null) => ({
    method: 'GET', path: '/api/v1/me/preferences', status: 200, body: { reportingCurrency: 'USD', monthlyIncomeGoal: goal, dividendCutThreshold: '0.10' },
  });
  async function openGoal() {
    fireEvent.click(await screen.findByRole('tab', { name: 'Metas y alertas' }));
    return within(await screen.findByRole('form', { name: 'Meta de ingreso pasivo' }));
  }

  it('muestra la meta actual y la guarda con PATCH (monto y moneda)', async () => {
    const fetchMock = mockFetch(routes([
      prefs({ amount: '1500', currency: 'USD' }),
      { method: 'PATCH', path: '/api/v1/me/preferences', status: 200, body: { reportingCurrency: 'USD', monthlyIncomeGoal: { amount: '1200000', currency: 'CLP' } } },
    ]));
    render(<SettingsScreen api={createApi()} />);
    const form = await openGoal();

    await vi.waitFor(() => expect((form.getByLabelText('Monto mensual') as HTMLInputElement).value).toBe('1500'));
    expect((form.getByLabelText('Moneda') as HTMLSelectElement).value).toBe('USD');
    fireEvent.change(form.getByLabelText('Monto mensual'), { target: { value: '1.200.000' } });
    fireEvent.change(form.getByLabelText('Moneda'), { target: { value: 'CLP' } });
    fireEvent.click(form.getByRole('button', { name: 'Guardar meta' }));

    await vi.waitFor(() => expect(calls(fetchMock)).toContain('PATCH /api/v1/me/preferences'));
    expect(lastBody(fetchMock, 'PATCH /api/v1/me/preferences')).toEqual({ monthlyIncomeGoal: { amount: '1200000', currency: 'CLP' } });
    expect((await form.findByRole('status')).textContent).toMatch(/Meta guardada: \$1\.200\.000 al mes/);
  });

  it('quita la meta con monthlyIncomeGoal null', async () => {
    const fetchMock = mockFetch(routes([
      prefs({ amount: '1500', currency: 'USD' }),
      { method: 'PATCH', path: '/api/v1/me/preferences', status: 200, body: { reportingCurrency: 'USD', monthlyIncomeGoal: null } },
    ]));
    render(<SettingsScreen api={createApi()} />);
    const form = await openGoal();
    fireEvent.click(await form.findByRole('button', { name: 'Quitar meta' }));

    await vi.waitFor(() => expect(lastBody(fetchMock, 'PATCH /api/v1/me/preferences')).toEqual({ monthlyIncomeGoal: null }));
    await vi.waitFor(() => expect((form.getByLabelText('Monto mensual') as HTMLInputElement).value).toBe(''));
    expect(form.queryByRole('button', { name: 'Quitar meta' })).toBeNull();
    expect((await form.findByRole('status')).textContent).toMatch(/Meta eliminada/);
  });

  it('sin meta no ofrece quitarla y valida el monto', async () => {
    const fetchMock = mockFetch(routes([prefs(null)]));
    render(<SettingsScreen api={createApi()} />);
    const form = await openGoal();
    expect(form.queryByRole('button', { name: 'Quitar meta' })).toBeNull();
    fireEvent.change(form.getByLabelText('Monto mensual'), { target: { value: '0' } });
    fireEvent.click(form.getByRole('button', { name: 'Guardar meta' }));
    expect((await form.findByRole('alert')).textContent).toMatch(/mayor que 0/);
    expect(calls(fetchMock).some((c) => c.startsWith('PATCH'))).toBe(false);
  });
});

describe('SettingsScreen — umbral de recorte del dividendo (P4)', () => {
  const prefs = (dividendCutThreshold = '0.10') => ({
    method: 'GET', path: '/api/v1/me/preferences', status: 200, body: { reportingCurrency: 'USD', monthlyIncomeGoal: null, dividendCutThreshold },
  });
  async function openThreshold() {
    fireEvent.click(await screen.findByRole('tab', { name: 'Metas y alertas' }));
    return within(await screen.findByRole('form', { name: 'Umbral de recorte' }));
  }

  it('muestra el umbral en % y lo guarda como fracción con PATCH', async () => {
    const fetchMock = mockFetch(routes([
      prefs('0.10'),
      { method: 'PATCH', path: '/api/v1/me/preferences', status: 200, body: { reportingCurrency: 'USD', monthlyIncomeGoal: null, dividendCutThreshold: '0.15' } },
    ]));
    render(<SettingsScreen api={createApi()} />);
    const form = await openThreshold();

    await vi.waitFor(() => expect((form.getByLabelText('Umbral de recorte (%)') as HTMLInputElement).value).toBe('10'));
    fireEvent.change(form.getByLabelText('Umbral de recorte (%)'), { target: { value: '15' } });
    fireEvent.click(form.getByRole('button', { name: 'Guardar umbral' }));

    await vi.waitFor(() => expect(lastBody(fetchMock, 'PATCH /api/v1/me/preferences')).toEqual({ dividendCutThreshold: '0.15' }));
    expect((await form.findByRole('status')).textContent).toMatch(/Umbral guardado: 15%/);
  });

  it('acepta decimales con coma (12,5 → "0.125")', async () => {
    const fetchMock = mockFetch(routes([
      prefs('0.10'),
      { method: 'PATCH', path: '/api/v1/me/preferences', status: 200, body: { reportingCurrency: 'USD', monthlyIncomeGoal: null, dividendCutThreshold: '0.125' } },
    ]));
    render(<SettingsScreen api={createApi()} />);
    const form = await openThreshold();
    await vi.waitFor(() => expect((form.getByLabelText('Umbral de recorte (%)') as HTMLInputElement).value).toBe('10'));
    fireEvent.change(form.getByLabelText('Umbral de recorte (%)'), { target: { value: '12,5' } });
    fireEvent.click(form.getByRole('button', { name: 'Guardar umbral' }));
    await vi.waitFor(() => expect(lastBody(fetchMock, 'PATCH /api/v1/me/preferences')).toEqual({ dividendCutThreshold: '0.125' }));
  });

  it.each(['0', '0,5', '99,5', '100', '-5', 'diez', ''])('rechaza "%s" (debe estar entre 1 y 99 %%) sin llamar a la API', async (value) => {
    const fetchMock = mockFetch(routes([prefs('0.10')]));
    render(<SettingsScreen api={createApi()} />);
    const form = await openThreshold();
    await vi.waitFor(() => expect((form.getByLabelText('Umbral de recorte (%)') as HTMLInputElement).value).toBe('10'));
    fireEvent.change(form.getByLabelText('Umbral de recorte (%)'), { target: { value } });
    fireEvent.click(form.getByRole('button', { name: 'Guardar umbral' }));

    expect((await form.findByRole('alert')).textContent).toMatch(/entre 1 y 99 %/);
    expect(calls(fetchMock)).not.toContain('PATCH /api/v1/me/preferences');
  });
});
