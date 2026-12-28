import { prisma } from '@ai-sales/database';
import { planBackfill, type BackfillRow } from '@ai-sales/database/backfill';

/**
 * Backfill de `normalized_name` y `dedupe_key` para prospectos existentes.
 *
 * Uso (con las columnas ya creadas y una base PostgreSQL disponible):
 *   pnpm --filter @ai-sales/database exec tsx scripts/backfill-sprint02.ts --dry-run
 *   pnpm --filter @ai-sales/database exec tsx scripts/backfill-sprint02.ts
 *
 * Requisito: haber creado las columnas como NULLABLE (ver docs/database/migration-sprint02.md).
 * Este script NO se ha ejecutado contra PostgreSQL real; su lógica pura sí está probada.
 */

const dryRun = process.argv.includes('--dry-run');

async function main(): Promise<void> {
  const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>`
    SELECT id, organization_id, company_name, domain, city, country
    FROM prospects
    ORDER BY organization_id ASC, created_at ASC, id ASC
  `;

  const input: BackfillRow[] = rows.map((row) => ({
    id: String(row.id),
    organizationId: String(row.organization_id),
    companyName: String(row.company_name ?? ''),
    domain: row.domain === null ? null : String(row.domain),
    city: row.city === null ? null : String(row.city),
    country: row.country === null ? null : String(row.country),
  }));

  const plan = planBackfill(input);

  console.log(`Prospectos: ${input.length}`);
  console.log(`Colisiones detectadas: ${plan.collisions.length}`);
  for (const collision of plan.collisions) {
    console.log(`  - ${collision.dedupeKey}: ${collision.ids.join(', ')} (se conserva el primero; los demás reciben sufijo -dupN)`);
  }
  if (dryRun) {
    console.log('Modo --dry-run: no se escribió nada.');
    return;
  }

  await prisma.$transaction(
    plan.updates.map((update) =>
      prisma.$executeRaw`
        UPDATE prospects
        SET normalized_name = ${update.normalizedName},
            dedupe_key = ${update.dedupeKey}
        WHERE id = ${update.id}::uuid
      `,
    ),
  );

  console.log(`Actualizados: ${plan.updates.length}. Ahora aplique el índice único y SET NOT NULL.`);
}

main()
  .catch((error: unknown) => {
    console.error('Backfill falló:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
