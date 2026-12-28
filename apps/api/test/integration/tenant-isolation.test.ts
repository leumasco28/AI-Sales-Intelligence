import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../src/app.js';

/**
 * Pruebas de integración REALES contra PostgreSQL.
 *
 * Sin base de datos disponible (Docker apagado o ausente) las pruebas NO se
 * reportan como exitosas: se marcan como omitidas con el motivo explícito.
 * Para ejecutarlas: `docker compose up -d && pnpm db:migrate && pnpm --filter @ai-sales/api test:integration`
 */

async function databaseAvailable(): Promise<boolean> {
  try {
    const app = await buildApp({ logger: false });
    await app.prisma.$queryRaw`SELECT 1`;
    await app.close();
    return true;
  } catch {
    return false;
  }
}

const dbUp = await databaseAvailable();

function integrationTest(name: string, fn: () => Promise<void>): void {
  if (!dbUp) {
    test(name, { skip: 'PostgreSQL no disponible: se requiere `docker compose up -d` y la migración aplicada' }, () => {});
    return;
  }
  test(name, fn);
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

const RUN_ID = `it${Date.now().toString(36)}`;

interface Session {
  organizationId: string;
  accessToken: string;
  email: string;
  userId: string;
}

async function createSession(
  app: Awaited<ReturnType<typeof buildApp>>,
  slug: string,
): Promise<Session> {
  const email = `${slug}-${RUN_ID}@test.local`;
  const response = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email, password: 'Contraseña123', fullName: `Usuario ${slug}`, organizationName: `Org ${slug}` },
  });
  assert.equal(response.statusCode, 201, response.body);
  const body = response.json() as {
    accessToken: string;
    user: { id: string };
    memberships: Array<{ organizationId: string }>;
  };
  const organizationId = body.memberships[0]?.organizationId;
  assert.ok(organizationId, 'el registro debe crear una membresía');
  return { organizationId, accessToken: body.accessToken, email, userId: body.user.id };
}

function auth(session: Session): Record<string, string> {
  return { authorization: `Bearer ${session.accessToken}` };
}

// ---------------------------------------------------------------------------
// Aislamiento multi-tenant
// ---------------------------------------------------------------------------

integrationTest('aislamiento multi-tenant entre dos organizaciones', async () => {
  const app = await buildApp({ logger: false });

  try {
    const orgA = await createSession(app, 'org-a');
    const orgB = await createSession(app, 'org-b');
    assert.notEqual(orgA.organizationId, orgB.organizationId);

    // --- Acceso a la propia organización ---
    const own = await app.inject({
      method: 'GET',
      url: `/api/v1/organizations/${orgA.organizationId}`,
      headers: auth(orgA),
    });
    assert.equal(own.statusCode, 200, own.body);

    // --- Acceso a la organización ajena: debe denegarse (404 sin filtrar existencia) ---
    const foreignOrg = await app.inject({
      method: 'GET',
      url: `/api/v1/organizations/${orgB.organizationId}`,
      headers: auth(orgA),
    });
    assert.equal(foreignOrg.statusCode, 404, foreignOrg.body);

    // --- Perfiles y productos aislados ---
    const profile = await app.inject({
      method: 'POST',
      url: `/api/v1/organizations/${orgA.organizationId}/profiles`,
      headers: auth(orgA),
      payload: { name: 'Perfil A' },
    });
    assert.equal(profile.statusCode, 201, profile.body);
    const profileId = (profile.json() as { id: string }).id;

    const foreignProfileRead = await app.inject({
      method: 'GET',
      url: `/api/v1/organizations/${orgB.organizationId}/profiles/${profileId}`,
      headers: auth(orgB),
    });
    assert.equal(foreignProfileRead.statusCode, 404, foreignProfileRead.body);

    const product = await app.inject({
      method: 'POST',
      url: `/api/v1/organizations/${orgA.organizationId}/profiles/${profileId}/products`,
      headers: auth(orgA),
      payload: { name: 'Producto A', price: 1000 },
    });
    assert.equal(product.statusCode, 201, product.body);

    const foreignProducts = await app.inject({
      method: 'GET',
      url: `/api/v1/organizations/${orgB.organizationId}/profiles/${profileId}/products`,
      headers: auth(orgB),
    });
    assert.equal(foreignProducts.statusCode, 404, foreignProducts.body);

    const listProductsInB = await app.inject({
      method: 'GET',
      url: `/api/v1/organizations/${orgB.organizationId}/profiles`,
      headers: auth(orgB),
    });
    assert.equal((listProductsInB.json() as unknown[]).length, 0, 'B no debe ver perfiles de A');

    // --- Campañas aisladas ---
    const campaign = await app.inject({
      method: 'POST',
      url: `/api/v1/organizations/${orgA.organizationId}/campaigns`,
      headers: auth(orgA),
      payload: { businessProfileId: profileId, name: 'Campaña A' },
    });
    assert.equal(campaign.statusCode, 201, campaign.body);
    const campaignId = (campaign.json() as { id: string }).id;

    const foreignCampaign = await app.inject({
      method: 'GET',
      url: `/api/v1/organizations/${orgB.organizationId}/campaigns/${campaignId}`,
      headers: auth(orgB),
    });
    assert.equal(foreignCampaign.statusCode, 404, foreignCampaign.body);

    const foreignCampaignStatus = await app.inject({
      method: 'PATCH',
      url: `/api/v1/organizations/${orgB.organizationId}/campaigns/${campaignId}/status`,
      headers: auth(orgB),
      payload: { status: 'RUNNING' },
    });
    assert.equal(foreignCampaignStatus.statusCode, 404, foreignCampaignStatus.body);

    // --- Prospectos aislados ---
    const prospect = await app.inject({
      method: 'POST',
      url: `/api/v1/organizations/${orgA.organizationId}/prospects`,
      headers: auth(orgA),
      payload: { companyName: 'Acme A', domain: `acme-${RUN_ID}.com` },
    });
    assert.equal(prospect.statusCode, 201, prospect.body);
    const prospectId = (prospect.json() as { id: string }).id;

    const foreignProspect = await app.inject({
      method: 'GET',
      url: `/api/v1/organizations/${orgB.organizationId}/prospects/${prospectId}`,
      headers: auth(orgB),
    });
    assert.equal(foreignProspect.statusCode, 404, foreignProspect.body);

    const foreignProspectPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/organizations/${orgB.organizationId}/prospects/${prospectId}`,
      headers: auth(orgB),
      payload: { city: 'Intrusión' },
    });
    assert.equal(foreignProspectPatch.statusCode, 404, foreignProspectPatch.body);

    // --- Aprobaciones aisladas ---
    const approval = await app.prisma.approval.create({
      data: {
        organizationId: orgA.organizationId,
        prospectId,
        approvalType: 'OUTREACH_MESSAGE',
        content: { message: 'Hola' },
        contentHash: 'a'.repeat(64),
      },
    });

    const foreignApproval = await app.inject({
      method: 'GET',
      url: `/api/v1/organizations/${orgB.organizationId}/approvals/${approval.id}`,
      headers: auth(orgB),
    });
    assert.equal(foreignApproval.statusCode, 404, foreignApproval.body);

    const foreignDecision = await app.inject({
      method: 'POST',
      url: `/api/v1/organizations/${orgB.organizationId}/approvals/${approval.id}/decision`,
      headers: auth(orgB),
      payload: { decision: 'APPROVED' },
    });
    assert.equal(foreignDecision.statusCode, 404, foreignDecision.body);

    // La aprobación sigue intacta tras el intento ajeno.
    const untouched = await app.prisma.approval.findUnique({ where: { id: approval.id } });
    assert.equal(untouched?.status, 'PENDING');
  } finally {
    await app.close();
  }
});

integrationTest('una aprobación con contenido alterado no puede aprobarse', async () => {
  const app = await buildApp({ logger: false });
  try {
    const org = await createSession(app, 'hash');
    const content = { message: 'Hola', price: 100 };
    const { hashContent } = await import('../../src/lib/content-hash.js');

    const approval = await app.prisma.approval.create({
      data: {
        organizationId: org.organizationId,
        approvalType: 'OUTREACH_MESSAGE',
        content: { message: 'Hola', price: 999 }, // contenido distinto al hash
        contentHash: hashContent(content),
      },
    });

    const decision = await app.inject({
      method: 'POST',
      url: `/api/v1/organizations/${org.organizationId}/approvals/${approval.id}/decision`,
      headers: auth(org),
      payload: { decision: 'APPROVED' },
    });
    assert.equal(decision.statusCode, 409, decision.body);
  } finally {
    await app.close();
  }
});

// ---------------------------------------------------------------------------
// Rotación y reutilización de refresh tokens
// ---------------------------------------------------------------------------

integrationTest('rotación, revocación y detección de reutilización de refresh tokens', async () => {
  const app = await buildApp({ logger: false });
  try {
    const email = `refresh-${RUN_ID}@test.local`;
    const register = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'Contraseña123' },
    });
    assert.equal(register.statusCode, 201, register.body);
    const first = register.json() as { refreshToken: string };

    // 1. Rotación: el token se puede canjear una vez por un par nuevo.
    const rotated = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: first.refreshToken },
    });
    assert.equal(rotated.statusCode, 200, rotated.body);
    const second = rotated.json() as { refreshToken: string };
    assert.notEqual(second.refreshToken, first.refreshToken);

    // 2. Reutilización: el token antiguo ya fue revocado y debe rechazarse.
    const reuse = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: first.refreshToken },
    });
    assert.equal(reuse.statusCode, 401, reuse.body);

    // 3. Revocación explícita (logout): el token vigente deja de servir.
    const logout = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      payload: { refreshToken: second.refreshToken },
    });
    assert.equal(logout.statusCode, 204, logout.body);

    const afterLogout = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: second.refreshToken },
    });
    assert.equal(afterLogout.statusCode, 401, afterLogout.body);

    // 4. Un token desconocido también se rechaza.
    const forged = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: 'x'.repeat(64) },
    });
    assert.equal(forged.statusCode, 401, forged.body);
  } finally {
    await app.close();
  }
});
