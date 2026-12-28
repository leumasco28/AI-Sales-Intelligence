// Roles y jerarquía de permisos (compartido frontend/backend).

export const ROLES = [
  'SUPERADMIN',
  'ORGANIZATION_ADMIN',
  'MANAGER',
  'RESEARCHER',
  'VIEWER',
] as const;

export type Role = (typeof ROLES)[number];

const ROLE_RANK: Record<Role, number> = {
  SUPERADMIN: 100,
  ORGANIZATION_ADMIN: 40,
  MANAGER: 30,
  RESEARCHER: 20,
  VIEWER: 10,
};

/**
 * Indica si `actual` alcanza el rol `required`.
 * SUPERADMIN satisface cualquier requisito a nivel de organización.
 */
export function hasAtLeastRole(actual: Role, required: Role): boolean {
  if (actual === 'SUPERADMIN') return true;
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

export const ROLE_LABELS: Record<Role, string> = {
  SUPERADMIN: 'Superadmin',
  ORGANIZATION_ADMIN: 'Administrador de organización',
  MANAGER: 'Manager',
  RESEARCHER: 'Investigador',
  VIEWER: 'Consulta',
};
