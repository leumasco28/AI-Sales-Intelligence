import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../hooks/useAuth';
import { useAsyncData } from '../hooks/useAsyncData';
import { request } from '../services/api';
import { OrgRequired } from '../components/OrgRequired';
import type { BusinessProfile, Product } from '../types';

function ProfilesContent({ organizationId }: { organizationId: string }): JSX.Element {
  const profiles = useAsyncData(
    () => request<BusinessProfile[]>(`/organizations/${organizationId}/profiles`),
    [organizationId],
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [profileName, setProfileName] = useState('');
  const [profileDescription, setProfileDescription] = useState('');
  const [valueProposition, setValueProposition] = useState('');

  const [productName, setProductName] = useState('');
  const [productPrice, setProductPrice] = useState('');
  const [productDescription, setProductDescription] = useState('');

  const products = useAsyncData(
    () =>
      selectedId
        ? request<Product[]>(`/organizations/${organizationId}/profiles/${selectedId}/products`)
        : Promise.resolve<Product[]>([]),
    [organizationId, selectedId],
  );

  useEffect(() => {
    const first = profiles.data?.[0];
    if (!selectedId && first) setSelectedId(first.id);
  }, [profiles.data, selectedId]);

  const run = async (action: () => Promise<void>): Promise<void> => {
    setError(null);
    try {
      await action();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Error inesperado');
    }
  };

  const createProfile = (event: FormEvent): void => {
    event.preventDefault();
    void run(async () => {
      const created = await request<BusinessProfile>(`/organizations/${organizationId}/profiles`, {
        method: 'POST',
        body: {
          name: profileName,
          description: profileDescription || undefined,
          valueProposition: valueProposition || undefined,
        },
      });
      setProfileName('');
      setProfileDescription('');
      setValueProposition('');
      setSelectedId(created.id);
      profiles.reload();
    });
  };

  const createProduct = (event: FormEvent): void => {
    event.preventDefault();
    if (!selectedId) return;
    void run(async () => {
      await request(`/organizations/${organizationId}/profiles/${selectedId}/products`, {
        method: 'POST',
        body: {
          name: productName,
          description: productDescription || undefined,
          price: productPrice ? Number(productPrice) : undefined,
        },
      });
      setProductName('');
      setProductPrice('');
      setProductDescription('');
      products.reload();
      // El contador de productos de la tarjeta del perfil se recalcula.
      profiles.reload();
    });
  };

  const toggleProduct = (product: Product): void => {
    if (!selectedId) return;
    void run(async () => {
      await request(
        `/organizations/${organizationId}/profiles/${selectedId}/products/${product.id}`,
        { method: 'PATCH', body: { active: !product.active } },
      );
      products.reload();
      profiles.reload();
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">Perfiles comerciales y productos</h1>
        <p className="text-sm text-slate-500">
          Defina qué vende su negocio y a quién se dirige antes de crear campañas.
        </p>
      </div>

      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card space-y-4">
          <h2 className="text-lg font-semibold text-slate-900">Perfiles</h2>

          {profiles.loading && <p className="text-sm text-slate-500">Cargando…</p>}
          {profiles.error && <p className="text-sm text-rose-600">{profiles.error}</p>}

          <ul className="divide-y divide-slate-100">
            {profiles.data?.map((profile) => (
              <li key={profile.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(profile.id)}
                  className={`flex w-full items-start justify-between gap-3 py-3 text-left ${
                    profile.id === selectedId ? 'text-brand-700' : 'text-slate-700 hover:text-brand-600'
                  }`}
                >
                  <span>
                    <span className="block text-sm font-medium">{profile.name}</span>
                    <span className="block text-xs text-slate-500">
                      {profile.description ?? 'Sin descripción'}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-slate-400">
                    {profile.productCount ?? 0} productos · {profile.campaignCount ?? 0} campañas
                  </span>
                </button>
              </li>
            ))}
            {profiles.data?.length === 0 && (
              <li className="py-2 text-sm text-slate-500">Aún no hay perfiles comerciales.</li>
            )}
          </ul>

          <form className="space-y-3 border-t border-slate-100 pt-4" onSubmit={createProfile}>
            <div>
              <label htmlFor="profile-name" className="label">
                Nombre del perfil
              </label>
              <input
                id="profile-name"
                className="input"
                required
                minLength={2}
                value={profileName}
                onChange={(event) => setProfileName(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="profile-description" className="label">
                Descripción
              </label>
              <textarea
                id="profile-description"
                className="input"
                rows={2}
                value={profileDescription}
                onChange={(event) => setProfileDescription(event.target.value)}
              />
            </div>
            <div>
              <label htmlFor="profile-value" className="label">
                Propuesta de valor
              </label>
              <textarea
                id="profile-value"
                className="input"
                rows={2}
                value={valueProposition}
                onChange={(event) => setValueProposition(event.target.value)}
              />
            </div>
            <button type="submit" className="btn-primary">
              Crear perfil
            </button>
          </form>
        </section>

        <section className="card space-y-4">
          <h2 className="text-lg font-semibold text-slate-900">Catálogo de productos y servicios</h2>

          {!selectedId && <p className="text-sm text-slate-500">Seleccione un perfil comercial.</p>}

          {selectedId && (
            <>
              {products.loading && <p className="text-sm text-slate-500">Cargando…</p>}
              {products.error && <p className="text-sm text-rose-600">{products.error}</p>}

              <ul className="divide-y divide-slate-100">
                {products.data?.map((product) => (
                  <li key={product.id} className="flex items-center justify-between gap-3 py-2">
                    <div>
                      <p className="text-sm font-medium text-slate-800">{product.name}</p>
                      <p className="text-xs text-slate-500">
                        {product.price ? `${product.currency} ${product.price}` : 'Precio no definido'}
                        {product.description ? ` · ${product.description}` : ''}
                      </p>
                    </div>
                    <button type="button" className="btn-secondary" onClick={() => toggleProduct(product)}>
                      {product.active ? 'Desactivar' : 'Activar'}
                    </button>
                  </li>
                ))}
                {products.data?.length === 0 && (
                  <li className="py-2 text-sm text-slate-500">Este perfil no tiene productos.</li>
                )}
              </ul>

              <form className="space-y-3 border-t border-slate-100 pt-4" onSubmit={createProduct}>
                <div>
                  <label htmlFor="product-name" className="label">
                    Producto o servicio
                  </label>
                  <input
                    id="product-name"
                    className="input"
                    required
                    minLength={2}
                    value={productName}
                    onChange={(event) => setProductName(event.target.value)}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="product-price" className="label">
                      Precio (COP)
                    </label>
                    <input
                      id="product-price"
                      className="input"
                      type="number"
                      min={0}
                      step="0.01"
                      value={productPrice}
                      onChange={(event) => setProductPrice(event.target.value)}
                    />
                  </div>
                  <div>
                    <label htmlFor="product-description" className="label">
                      Descripción
                    </label>
                    <input
                      id="product-description"
                      className="input"
                      value={productDescription}
                      onChange={(event) => setProductDescription(event.target.value)}
                    />
                  </div>
                </div>
                <button type="submit" className="btn-primary">
                  Agregar producto
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

export function ProfilesPage(): JSX.Element {
  const { activeOrganizationId } = useAuth();
  if (!activeOrganizationId) return <OrgRequired />;
  return <ProfilesContent organizationId={activeOrganizationId} />;
}
