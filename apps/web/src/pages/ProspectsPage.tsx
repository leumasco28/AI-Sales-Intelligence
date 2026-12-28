import { useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useAsyncData } from '../hooks/useAsyncData';
import { request } from '../services/api';
import { OrgRequired } from '../components/OrgRequired';
import { StatusBadge } from '../components/StatusBadge';
import type { CsvImportResult, Paginated, Prospect } from '../types';

const STATUSES = [
  'NEW',
  'RESEARCHING',
  'RESEARCHED',
  'QUALIFIED',
  'MESSAGE_PREPARED',
  'PENDING_APPROVAL',
  'APPROVED',
  'REJECTED',
] as const;

function ProspectsContent({ organizationId }: { organizationId: string }): JSX.Element {
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');

  const [companyName, setCompanyName] = useState('');
  const [domain, setDomain] = useState('');
  const [city, setCity] = useState('');
  const [country, setCountry] = useState('Colombia');

  const [csvText, setCsvText] = useState('');
  const [importResult, setImportResult] = useState<CsvImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const query = new URLSearchParams({ page: String(page), pageSize: '20' });
  if (search) query.set('search', search);
  if (status) query.set('status', status);

  const prospects = useAsyncData(
    () => request<Paginated<Prospect>>(`/organizations/${organizationId}/prospects?${query.toString()}`),
    [organizationId, page, search, status],
  );

  const run = async (action: () => Promise<void>): Promise<void> => {
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Error inesperado');
    }
  };

  const submitSearch = (event: FormEvent): void => {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const createProspect = (event: FormEvent): void => {
    event.preventDefault();
    void run(async () => {
      await request(`/organizations/${organizationId}/prospects`, {
        method: 'POST',
        body: {
          companyName,
          domain: domain || undefined,
          city: city || undefined,
          country: country || undefined,
        },
      });
      setCompanyName('');
      setDomain('');
      setCity('');
      prospects.reload();
    });
  };

  const importCsv = (): void => {
    void run(async () => {
      const result = await request<CsvImportResult>(`/organizations/${organizationId}/prospects/import`, {
        method: 'POST',
        body: { csv: csvText },
      });
      setImportResult(result);
      prospects.reload();
    });
  };

  const changeStatus = (prospect: Prospect, nextStatus: string): void => {
    void run(async () => {
      await request(`/organizations/${organizationId}/prospects/${prospect.id}`, {
        method: 'PATCH',
        body: { status: nextStatus },
      });
      prospects.reload();
    });
  };

  const totalPages = prospects.data ? Math.max(1, Math.ceil(prospects.data.total / prospects.data.pageSize)) : 1;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Prospectos</h1>
        <p className="text-sm text-slate-500">
          Importe empresas por CSV o regístrelas manualmente. La deduplicación se hace por dominio y nombre.
        </p>
      </div>

      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2 space-y-4">
          <form className="flex flex-wrap items-end gap-2" onSubmit={submitSearch}>
            <div className="min-w-48 flex-1">
              <label htmlFor="search" className="label">
                Buscar
              </label>
              <input
                id="search"
                className="input"
                placeholder="Empresa, dominio o ciudad"
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="status-filter" className="label">
                Estado
              </label>
              <select
                id="status-filter"
                className="input"
                value={status}
                onChange={(event) => {
                  setPage(1);
                  setStatus(event.target.value);
                }}
              >
                <option value="">Todos</option>
                {STATUSES.map((item) => (
                  <option key={item} value={item}>
                    {item.replaceAll('_', ' ')}
                  </option>
                ))}
              </select>
            </div>
            <button type="submit" className="btn-secondary">
              Filtrar
            </button>
          </form>

          <div className="card overflow-x-auto p-0">
            {prospects.loading && <p className="p-5 text-sm text-slate-500">Cargando…</p>}
            {prospects.error && <p className="p-5 text-sm text-rose-600">{prospects.error}</p>}
            {prospects.data && (
              <>
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Empresa</th>
                      <th className="px-4 py-3">Ciudad</th>
                      <th className="px-4 py-3">Contactos</th>
                      <th className="px-4 py-3">Estado</th>
                      <th className="px-4 py-3">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {prospects.data.items.map((prospect) => (
                      <tr key={prospect.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <p className="font-medium text-slate-800">{prospect.companyName}</p>
                          <p className="text-xs text-slate-500">{prospect.domain ?? 'Sin dominio'}</p>
                        </td>
                        <td className="px-4 py-3 text-slate-600">{prospect.city ?? '—'}</td>
                        <td className="px-4 py-3 text-slate-600">{prospect.contactCount ?? 0}</td>
                        <td className="px-4 py-3">
                          <StatusBadge status={prospect.status} />
                        </td>
                        <td className="px-4 py-3">
                          <select
                            className="input max-w-44"
                            value={prospect.status}
                            onChange={(event) => changeStatus(prospect, event.target.value)}
                            aria-label={`Cambiar estado de ${prospect.companyName}`}
                          >
                            {STATUSES.map((item) => (
                              <option key={item} value={item}>
                                {item.replaceAll('_', ' ')}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                    {prospects.data.items.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                          No hay prospectos con estos filtros.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>

                <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
                  <span>
                    {prospects.data.total} registro(s) · página {prospects.data.page} de {totalPages}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={page <= 1}
                      onClick={() => setPage((current) => Math.max(1, current - 1))}
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={page >= totalPages}
                      onClick={() => setPage((current) => current + 1)}
                    >
                      Siguiente
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="space-y-6">
          <section className="card space-y-3">
            <h2 className="text-lg font-semibold text-slate-900">Nuevo prospecto</h2>
            <form className="space-y-3" onSubmit={createProspect}>
              <div>
                <label htmlFor="company-name" className="label">
                  Empresa
                </label>
                <input
                  id="company-name"
                  className="input"
                  required
                  minLength={2}
                  value={companyName}
                  onChange={(event) => setCompanyName(event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="company-domain" className="label">
                  Dominio
                </label>
                <input
                  id="company-domain"
                  className="input"
                  placeholder="empresa.com"
                  value={domain}
                  onChange={(event) => setDomain(event.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="company-city" className="label">
                    Ciudad
                  </label>
                  <input
                    id="company-city"
                    className="input"
                    value={city}
                    onChange={(event) => setCity(event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="company-country" className="label">
                    País
                  </label>
                  <input
                    id="company-country"
                    className="input"
                    value={country}
                    onChange={(event) => setCountry(event.target.value)}
                  />
                </div>
              </div>
              <button type="submit" className="btn-primary w-full">
                Registrar
              </button>
            </form>
          </section>

          <section className="card space-y-3">
            <h2 className="text-lg font-semibold text-slate-900">Importar CSV</h2>
            <p className="text-xs text-slate-500">
              Cabecera requerida: <code>company_name</code>. Opcionales: domain, website, industry,
              city, country, email, contact_name, job_title.
            </p>
            <input
              type="file"
              accept=".csv,text/csv"
              className="block w-full text-sm text-slate-600"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void file.text().then(setCsvText);
              }}
            />
            <textarea
              className="input font-mono text-xs"
              rows={6}
              placeholder={'company_name,domain,city\nAcme S.A.S.,acme.com,Bogotá'}
              value={csvText}
              onChange={(event) => setCsvText(event.target.value)}
            />
            <button type="button" className="btn-primary w-full" disabled={!csvText.trim()} onClick={importCsv}>
              Importar
            </button>

            {importResult && (
              <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                <p>
                  {importResult.total} fila(s): {importResult.created} creadas, {importResult.updated}{' '}
                  actualizadas, {importResult.failed} con error.
                </p>
                {importResult.errors.length > 0 && (
                  <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs text-rose-600">
                    {importResult.errors.map((item) => (
                      <li key={`${item.row}-${item.message}`}>
                        Fila {item.row}: {item.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

export function ProspectsPage(): JSX.Element {
  const { activeOrganizationId } = useAuth();
  if (!activeOrganizationId) return <OrgRequired />;
  return <ProspectsContent organizationId={activeOrganizationId} />;
}
