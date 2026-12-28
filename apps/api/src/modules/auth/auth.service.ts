import type { FastifyInstance } from 'fastify';
import type { Membership, Organization, User } from '@ai-sales/database';
import type { LoginInput, RegisterInput } from '@ai-sales/shared';
import { env } from '../../config/env.js';
import { ConflictError, UnauthorizedError } from '../../lib/errors.js';
import { hashPassword, verifyPassword } from '../../lib/password.js';
import { generateRefreshToken, hashToken } from '../../lib/tokens.js';
import { slugify } from '../../lib/slug.js';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface AuthResult extends AuthTokens {
  user: { id: string; email: string; fullName: string | null };
  memberships: Array<{ organizationId: string; organizationName: string; organizationSlug: string; role: string }>;
}

type App = FastifyInstance;

/** Reserva un slug único añadiendo sufijos numéricos si hace falta. */
async function uniqueSlug(app: App, base: string): Promise<string> {
  const seed = base.length > 0 ? base.slice(0, 90) : 'organizacion';
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = attempt === 0 ? seed : `${seed}-${attempt + 1}`;
    const exists = await app.prisma.organization.findUnique({ where: { slug: candidate } });
    if (!exists) return candidate;
  }
  throw new ConflictError('No fue posible generar un slug único');
}

async function issueTokens(app: App, user: Pick<User, 'id' | 'email'>): Promise<AuthTokens> {
  const accessToken = app.jwt.sign({ sub: user.id, email: user.email });
  const refreshToken = generateRefreshToken();
  const expiresAt = new Date(Date.now() + env.REFRESH_TOKEN_EXPIRES_IN_DAYS * 24 * 60 * 60 * 1000);

  await app.prisma.refreshToken.create({
    data: { userId: user.id, tokenHash: hashToken(refreshToken), expiresAt },
  });

  return { accessToken, refreshToken };
}

function toMembershipSummary(membership: Membership & { organization: Organization }) {
  return {
    organizationId: membership.organizationId,
    organizationName: membership.organization.name,
    organizationSlug: membership.organization.slug,
    role: membership.role,
  };
}

export async function registerUser(app: App, input: RegisterInput): Promise<AuthResult> {
  const existing = await app.prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw new ConflictError('Ya existe una cuenta con ese correo');

  const passwordHash = await hashPassword(input.password);

  const user = await app.prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: { email: input.email, passwordHash, fullName: input.fullName ?? null },
    });

    if (input.organizationName) {
      const slug = input.organizationSlug ?? (await uniqueSlug(app, slugify(input.organizationName)));
      const organization = await tx.organization.create({
        data: { name: input.organizationName, slug },
      });
      await tx.membership.create({
        data: { organizationId: organization.id, userId: created.id, role: 'ORGANIZATION_ADMIN' },
      });
    }

    return created;
  });

  const tokens = await issueTokens(app, user);
  const memberships = await app.prisma.membership.findMany({
    where: { userId: user.id },
    include: { organization: true },
  });

  return {
    ...tokens,
    user: { id: user.id, email: user.email, fullName: user.fullName },
    memberships: memberships.map(toMembershipSummary),
  };
}

export async function loginUser(app: App, input: LoginInput): Promise<AuthResult> {
  const user = await app.prisma.user.findUnique({ where: { email: input.email } });
  // Mismo error para usuario inexistente y contraseña incorrecta.
  if (!user || !user.isActive) throw new UnauthorizedError('Credenciales inválidas');

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) throw new UnauthorizedError('Credenciales inválidas');

  const tokens = await issueTokens(app, user);
  const memberships = await app.prisma.membership.findMany({
    where: { userId: user.id },
    include: { organization: true },
  });

  return {
    ...tokens,
    user: { id: user.id, email: user.email, fullName: user.fullName },
    memberships: memberships.map(toMembershipSummary),
  };
}

/** Rotación de refresh token: el usado se revoca y se emite uno nuevo. */
export async function refreshSession(app: App, refreshToken: string): Promise<AuthTokens> {
  const stored = await app.prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(refreshToken) },
    include: { user: true },
  });

  if (!stored || stored.revokedAt || stored.expiresAt.getTime() <= Date.now() || !stored.user.isActive) {
    throw new UnauthorizedError('Sesión inválida o expirada');
  }

  await app.prisma.refreshToken.update({
    where: { id: stored.id },
    data: { revokedAt: new Date() },
  });

  return issueTokens(app, stored.user);
}

export async function logout(app: App, refreshToken: string): Promise<void> {
  await app.prisma.refreshToken.updateMany({
    where: { tokenHash: hashToken(refreshToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function getSessionProfile(app: App, userId: string) {
  const user = await app.prisma.user.findUnique({
    where: { id: userId },
    include: { memberships: { include: { organization: true } } },
  });
  if (!user) throw new UnauthorizedError('Usuario no encontrado');

  return {
    user: { id: user.id, email: user.email, fullName: user.fullName },
    memberships: user.memberships.map(toMembershipSummary),
  };
}
