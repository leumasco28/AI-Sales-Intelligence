import { prisma } from '../src/index.js';

/**
 * Seed idempotente de demostración (Sprint 03).
 *
 * Crea una organización con dos perfiles de negocio de ejemplo (Café El Regio y KMuffis),
 * sus productos y una campaña con `researchConfig`. El motor de investigación no conoce
 * estos nombres: son solo datos de configuración inicial.
 *
 * Uso: pnpm --filter @ai-sales/database db:seed
 * Es idempotente: se puede ejecutar varias veces sin duplicar registros.
 */

const DEMO_SLUG = 'demo-sprint03';
const DEMO_EMAIL = 'demo@ai-sales.local';
// Solo para el seed local: la API aplica el hash scrypt al registrar usuarios reales.
// Esta cuenta no debe usarse fuera de desarrollo.
const DEMO_USER_ID = '00000000-0000-4000-8000-000000000001';

interface ProfileSeed {
  name: string;
  description: string;
  valueProposition: string;
  targetAudience: Record<string, unknown>;
  geographicCoverage: Record<string, unknown>;
  products: Array<{ name: string; description: string; price: number }>;
}

const PROFILES: ProfileSeed[] = [
  {
    name: 'Café El Regio',
    description: 'Café premium colombiano para consumo corporativo y eventos.',
    valueProposition: 'Café de origen con suministro recurrente y servicio para oficinas, hoteles y restaurantes.',
    targetAudience: {
      segments: ['oficinas', 'hoteles', 'restaurantes', 'empresas', 'organizadores de eventos', 'regalos corporativos'],
    },
    geographicCoverage: { country: 'Colombia', region: 'Santander', cities: ['Bucaramanga', 'Floridablanca', 'Girón', 'Piedecuesta'] },
    products: [
      { name: 'Suministro recurrente de café', description: 'Entrega periódica de café tostado para oficinas.', price: 250000 },
      { name: 'Café para empleados', description: 'Estación de café con insumos para el equipo de una oficina.', price: 180000 },
      { name: 'Regalos corporativos', description: 'Cajas de café premium personalizadas para fin de año o eventos.', price: 120000 },
    ],
  },
  {
    name: 'KMuffis',
    description: 'Panadería y repostería artesanal para empresas y eventos.',
    valueProposition: 'Snacks y mesas de postres personalizadas con entrega para eventos corporativos.',
    targetAudience: {
      segments: ['oficinas', 'empresas', 'organizadores de eventos', 'hoteles', 'regalos corporativos'],
    },
    geographicCoverage: { country: 'Colombia', cities: ['Bucaramanga'] },
    products: [
      { name: 'Snacks corporativos', description: 'Cajas de repostería para reuniones y capacitaciones.', price: 90000 },
      { name: 'Catering de postres', description: 'Mesa de postres para eventos empresariales.', price: 350000 },
      { name: 'Regalos personalizados', description: 'Empaques personalizados con motivo de eventos.', price: 75000 },
    ],
  },
];

async function main(): Promise<void> {
  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.upsert({
      where: { email: DEMO_EMAIL },
      update: {},
      create: {
        id: DEMO_USER_ID,
        email: DEMO_EMAIL,
        passwordHash: 'seed:no-login',
        fullName: 'Usuario de demostración',
      },
    });

    const organization = await tx.organization.upsert({
      where: { slug: DEMO_SLUG },
      update: {},
      create: { name: 'Organización de demostración', slug: DEMO_SLUG },
    });

    await tx.membership.upsert({
      where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
      update: {},
      create: { organizationId: organization.id, userId: user.id, role: 'ORGANIZATION_ADMIN' },
    });

    let profilesCreated = 0;
    let productsCreated = 0;

    for (const seed of PROFILES) {
      const existing = await tx.businessProfile.findFirst({
        where: { organizationId: organization.id, name: seed.name },
      });
      const profile =
        existing ??
        (await tx.businessProfile.create({
          data: {
            organizationId: organization.id,
            name: seed.name,
            description: seed.description,
            valueProposition: seed.valueProposition,
            targetAudience: seed.targetAudience,
            geographicCoverage: seed.geographicCoverage,
          },
        }));
      if (!existing) profilesCreated += 1;

      for (const product of seed.products) {
        const exists = await tx.product.findFirst({
          where: { organizationId: organization.id, businessProfileId: profile.id, name: product.name },
        });
        if (!exists) {
          await tx.product.create({
            data: {
              organizationId: organization.id,
              businessProfileId: profile.id,
              name: product.name,
              description: product.description,
              price: product.price,
            },
          });
          productsCreated += 1;
        }
      }
    }

    const campaignName = 'Prospección local (demostración)';
    const existingCampaign = await tx.campaign.findFirst({
      where: { organizationId: organization.id, name: campaignName },
    });
    if (!existingCampaign) {
      const profile = await tx.businessProfile.findFirstOrThrow({
        where: { organizationId: organization.id, name: 'Café El Regio' },
      });
      await tx.campaign.create({
        data: {
          organizationId: organization.id,
          businessProfileId: profile.id,
          name: campaignName,
          objective: 'Identificar oficinas y hoteles interesados en suministro de café.',
          targetIndustries: ['oficinas', 'hoteles', 'restaurantes'],
          targetLocations: [{ country: 'Colombia', city: 'Bucaramanga' }],
          searchConfig: { providers: ['mock'], keywords: ['café corporativo'], excludedKeywords: [], maxResultsPerProvider: 20, minConfidence: 0, includeCustomerProfile: true },
          limits: { maxDiscoveryRuns: 10, maxCandidatesPerRun: 50, maxProspects: 200 },
          researchConfig: { providers: ['manual', 'mock'], aiEnabled: true, maxSources: 5, minConfidence: 0, focusAreas: ['ACTIVITY', 'NEEDS'] },
        },
      });
    }

    return { organizationId: organization.id, profilesCreated, productsCreated };
  });

  console.log(
    `Seed completado: organización ${result.organizationId} (${result.profilesCreated} perfiles y ${result.productsCreated} productos nuevos).`,
  );
}

main()
  .catch((error: unknown) => {
    console.error('Seed falló:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
