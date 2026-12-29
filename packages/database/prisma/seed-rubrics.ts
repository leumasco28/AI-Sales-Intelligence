import { prisma } from '../src/index.js';
import { INITIAL_RUBRICS, type RubricDefinition } from '../src/research/rubric-definitions.js';

/**
 * Siembra las rúbricas comerciales iniciales (El Regio y KMuffis).
 *
 * Idempotente y NO destructivo:
 * - busca el BusinessProfile por nombre exacto y lo crea si no existe;
 * - si ya hay una rúbrica con ese nombre y versión, no la duplica ni la sobrescribe;
 * - una rúbrica existente de otra versión se conserva intacta.
 *
 * Uso: pnpm --filter @ai-sales/database db:seed:rubrics
 */
export interface RubricSeedResult {
  business: { name: string; id: string; created: boolean };
  rubric: { name: string; version: number; id: string; created: boolean } | null;
}

async function seedOne(organizationId: string, definition: RubricDefinition): Promise<RubricSeedResult> {
  const business = await prisma.businessProfile.findFirst({ where: { organizationId, name: definition.businessName } });
  const profile =
    business ??
    (await prisma.businessProfile.create({
      data: {
        organizationId,
        name: definition.businessName,
        description: definition.criteria.map((criterion) => criterion.name).join(', ').slice(0, 500),
      },
    }));

  const existing = await prisma.businessAssessmentRubric.findFirst({
    where: { businessProfileId: profile.id, name: definition.name, version: definition.version },
  });

  if (existing) {
    return { business: { name: profile.name, id: profile.id, created: !business }, rubric: { name: existing.name, version: existing.version, id: existing.id, created: false } };
  }

  const maxVersion = await prisma.businessAssessmentRubric.findFirst({
    where: { businessProfileId: profile.id },
    orderBy: { version: 'desc' },
    select: { version: true },
  });

  const created = await prisma.businessAssessmentRubric.create({
    data: {
      organizationId,
      businessProfileId: profile.id,
      name: definition.name,
      // Nunca se reutiliza una versión existente.
      version: Math.max(definition.version, (maxVersion?.version ?? 0) + 1),
      criteria: definition.criteria as unknown as object,
    },
  });

  return { business: { name: profile.name, id: profile.id, created: !business }, rubric: { name: created.name, version: created.version, id: created.id, created: true } };
}

export async function seedInitialRubrics(organizationId: string): Promise<RubricSeedResult[]> {
  const organization = await prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true } });
  if (!organization) throw new Error('NOT_FOUND: organización no encontrada');

  const results: RubricSeedResult[] = [];
  for (const definition of INITIAL_RUBRICS) {
    results.push(await seedOne(organizationId, definition));
  }
  return results;
}

async function main(): Promise<void> {
  const organizationId = process.argv[2] ?? process.env.SEED_ORGANIZATION_ID;
  if (!organizationId) {
    console.error('Uso: tsx prisma/seed-rubrics.ts <organizationId>  (o SEED_ORGANIZATION_ID)');
    process.exitCode = 1;
    return;
  }

  const results = await seedInitialRubrics(organizationId);
  for (const result of results) {
    console.log(
      `${result.business.name}: perfil ${result.business.created ? 'creado' : 'existente'} · ` +
        (result.rubric
          ? `rúbrica ${result.rubric.created ? 'creada' : 'ya existía'} v${result.rubric.version} (${result.rubric.name})`
          : 'sin rúbrica'),
    );
  }
}

main()
  .catch((error: unknown) => {
    console.error('Seed de rúbricas falló:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
