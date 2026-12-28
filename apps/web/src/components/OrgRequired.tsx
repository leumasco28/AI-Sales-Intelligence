import { Link } from 'react-router-dom';

export function OrgRequired(): JSX.Element {
  return (
    <div className="card mx-auto max-w-lg text-center">
      <h2 className="text-lg font-semibold text-slate-900">Seleccione o cree una organización</h2>
      <p className="mt-2 text-sm text-slate-600">
        Todos los datos comerciales pertenecen a una organización y quedan aislados de las demás.
      </p>
      <Link to="/organizations" className="btn-primary mt-4">
        Ir a organizaciones
      </Link>
    </div>
  );
}
