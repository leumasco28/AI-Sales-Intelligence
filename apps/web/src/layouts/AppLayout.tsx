import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';

const NAV_ITEMS = [
  { to: '/', label: 'Panel', end: true },
  { to: '/organizations', label: 'Organizaciones' },
  { to: '/profiles', label: 'Perfiles y productos' },
  { to: '/campaigns', label: 'Campañas' },
  { to: '/prospects', label: 'Prospectos' },
  { to: '/research', label: 'Investigación y evaluaciones' },
  { to: '/rubrics', label: 'Rúbricas' },
  { to: '/approvals', label: 'Aprobaciones' },
  { to: '/activities', label: 'Actividades' },
];

export function AppLayout(): JSX.Element {
  const { user, memberships, activeOrganizationId, selectOrganization, logout } = useAuth();
  const navigate = useNavigate();

  const handleLogout = async (): Promise<void> => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <div className="flex min-h-screen">
      <aside className="hidden w-64 shrink-0 flex-col bg-slate-900 text-slate-100 md:flex">
        <div className="px-6 py-6">
          <p className="text-lg font-semibold leading-tight">AI Sales</p>
          <p className="text-sm text-slate-400">Intelligence</p>
        </div>
        <nav className="flex-1 space-y-1 px-3">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `block rounded-lg px-3 py-2 text-sm transition ${
                  isActive ? 'bg-brand-600 text-white' : 'text-slate-300 hover:bg-slate-800'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-slate-800 px-6 py-4 text-xs text-slate-400">
          MVP supervisado · v0.1.0
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 md:px-6">
          <div className="flex items-center gap-3">
            <label htmlFor="org-selector" className="text-sm font-medium text-slate-600">
              Organización
            </label>
            <select
              id="org-selector"
              className="input max-w-xs"
              value={activeOrganizationId ?? ''}
              onChange={(event) => selectOrganization(event.target.value)}
              disabled={memberships.length === 0}
            >
              {memberships.length === 0 && <option value="">Sin organizaciones</option>}
              {memberships.map((membership) => (
                <option key={membership.organizationId} value={membership.organizationId}>
                  {membership.organizationName} ({membership.role})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-4 text-sm">
            <span className="text-slate-600">{user?.email}</span>
            <button type="button" className="btn-secondary" onClick={() => void handleLogout()}>
              Cerrar sesión
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 md:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
