import { useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useAsyncData } from '../hooks/useAsyncData';
import { request } from '../services/api';
import { StatusBadge } from '../components/StatusBadge';
import type { Member, Organization } from '../types';

const ROLE_OPTIONS = ['ORGANIZATION_ADMIN', 'MANAGER', 'RESEARCHER', 'VIEWER'] as const;

export function OrganizationsPage(): JSX.Element {
  const { activeOrganizationId, selectOrganization, refreshMemberships, memberships } = useAuth();

  const organizations = useAsyncData(() => request<Organization[]>('/organizations'), []);
  const members = useAsyncData(
    () =>
      activeOrganizationId
        ? request<Member[]>(`/organizations/${activeOrganizationId}/members`)
        : Promise.resolve<Member[]>([]),
    [activeOrganizationId],
  );

  const [name, setName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<string>('VIEWER');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeMembership = memberships.find((m) => m.organizationId === activeOrganizationId);
  const isAdmin =
    activeMembership?.role === 'ORGANIZATION_ADMIN' || activeMembership?.role === 'SUPERADMIN';

  const run = async (action: () => Promise<void>): Promise<void> => {
    setError(null);
    setMessage(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Error inesperado');
    }
  };

  const createOrganization = (event: FormEvent): void => {
    event.preventDefault();
    void run(async () => {
      const created = await request<Organization>('/organizations', {
        method: 'POST',
        body: { name },
      });
      setName('');
      organizations.reload();
      await refreshMemberships();
      selectOrganization(created.id);
      setMessage(`Organización "${created.name}" creada.`);
    });
  };

  const addMember = (event: FormEvent): void => {
    event.preventDefault();
    if (!activeOrganizationId) return;
    void run(async () => {
      await request(`/organizations/${activeOrganizationId}/members`, {
        method: 'POST',
        body: { email: memberEmail, role: memberRole },
      });
      setMemberEmail('');
      members.reload();
      setMessage('Miembro incorporado.');
    });
  };

  const changeRole = (userId: string, role: string): void => {
    if (!activeOrganizationId) return;
    void run(async () => {
      await request(`/organizations/${activeOrganizationId}/members/${userId}`, {
        method: 'PATCH',
        body: { role },
      });
      members.reload();
    });
  };

  const removeMember = (userId: string): void => {
    if (!activeOrganizationId) return;
    void run(async () => {
      await request(`/organizations/${activeOrganizationId}/members/${userId}`, { method: 'DELETE' });
      members.reload();
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Organizaciones</h1>
        <p className="text-sm text-slate-500">
          Cada organización tiene sus propios datos, usuarios y permisos.
        </p>
      </div>

      {message && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{message}</p>}
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card space-y-4">
          <h2 className="text-lg font-semibold text-slate-900">Mis organizaciones</h2>

          {organizations.loading && <p className="text-sm text-slate-500">Cargando…</p>}
          {organizations.error && <p className="text-sm text-rose-600">{organizations.error}</p>}

          <ul className="divide-y divide-slate-100">
            {organizations.data?.map((organization) => (
              <li key={organization.id} className="flex items-center justify-between gap-3 py-2">
                <div>
                  <p className="text-sm font-medium text-slate-800">{organization.name}</p>
                  <p className="text-xs text-slate-500">
                    {organization.slug} · {organization.role}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={organization.status} />
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={organization.id === activeOrganizationId}
                    onClick={() => selectOrganization(organization.id)}
                  >
                    {organization.id === activeOrganizationId ? 'Activa' : 'Usar'}
                  </button>
                </div>
              </li>
            ))}
            {organizations.data?.length === 0 && (
              <li className="py-2 text-sm text-slate-500">Aún no pertenece a ninguna organización.</li>
            )}
          </ul>

          <form className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-4" onSubmit={createOrganization}>
            <div className="min-w-48 flex-1">
              <label htmlFor="org-name" className="label">
                Nueva organización
              </label>
              <input
                id="org-name"
                className="input"
                required
                minLength={2}
                placeholder="Mi Empresa S.A.S."
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <button type="submit" className="btn-primary">
              Crear
            </button>
          </form>
        </section>

        <section className="card space-y-4">
          <h2 className="text-lg font-semibold text-slate-900">Miembros de la organización activa</h2>

          {!activeOrganizationId && (
            <p className="text-sm text-slate-500">Seleccione una organización para ver sus miembros.</p>
          )}

          {activeOrganizationId && (
            <>
              {members.loading && <p className="text-sm text-slate-500">Cargando…</p>}
              {members.error && <p className="text-sm text-rose-600">{members.error}</p>}

              <ul className="divide-y divide-slate-100">
                {members.data?.map((member) => (
                  <li key={member.userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <p className="text-sm font-medium text-slate-800">{member.fullName ?? member.email}</p>
                      <p className="text-xs text-slate-500">{member.email}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        className="input max-w-52"
                        value={ROLE_OPTIONS.includes(member.role as (typeof ROLE_OPTIONS)[number]) ? member.role : 'VIEWER'}
                        disabled={!isAdmin}
                        onChange={(event) => changeRole(member.userId, event.target.value)}
                      >
                        {ROLE_OPTIONS.map((role) => (
                          <option key={role} value={role}>
                            {role}
                          </option>
                        ))}
                      </select>
                      {isAdmin && (
                        <button
                          type="button"
                          className="btn-danger"
                          onClick={() => removeMember(member.userId)}
                        >
                          Quitar
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>

              <form className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-4" onSubmit={addMember}>
                <div className="min-w-52 flex-1">
                  <label htmlFor="member-email" className="label">
                    Correo de un usuario registrado
                  </label>
                  <input
                    id="member-email"
                    type="email"
                    className="input"
                    required
                    disabled={!isAdmin}
                    value={memberEmail}
                    onChange={(event) => setMemberEmail(event.target.value)}
                  />
                </div>
                <div>
                  <label htmlFor="member-role" className="label">
                    Rol
                  </label>
                  <select
                    id="member-role"
                    className="input"
                    disabled={!isAdmin}
                    value={memberRole}
                    onChange={(event) => setMemberRole(event.target.value)}
                  >
                    {ROLE_OPTIONS.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </div>
                <button type="submit" className="btn-primary" disabled={!isAdmin}>
                  Incorporar
                </button>
              </form>
              {!isAdmin && (
                <p className="text-xs text-slate-500">
                  Solo un administrador de la organización puede gestionar miembros.
                </p>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
