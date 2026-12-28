import type { FastifyInstance } from 'fastify';
import type { Prisma, Prospect } from '@ai-sales/database';
import { csvProspectRowSchema, type CsvProspectRow } from '@ai-sales/shared';
import { parseCsv } from '../../lib/csv.js';
import { normalizeDomain } from '../../lib/domain.js';

/** Normaliza el nombre de empresa para comparaciones: minúsculas, espacios simples. */
export function normalizeCompanyName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface UpsertProspectInput {
  organizationId: string;
  companyName: string;
  domain?: string | null;
  website?: string | null;
  industry?: string | null;
  description?: string | null;
  address?: string | null;
  city?: string | null;
  country?: string | null;
}

/**
 * Deduplicación de prospectos dentro de una organización:
 *  1. Dominio normalizado (único por organización) cuando existe.
 *  2. Nombre de empresa normalizado cuando no hay dominio.
 * Los datos vacíos del nuevo registro nunca borran los existentes.
 */
export async function upsertProspect(
  app: FastifyInstance,
  input: UpsertProspectInput,
): Promise<{ prospect: Prospect; created: boolean }> {
  const domain = normalizeDomain(input.domain ?? input.website ?? null);

  const data: Prisma.ProspectUncheckedCreateInput = {
    organizationId: input.organizationId,
    companyName: input.companyName.trim(),
    domain,
    website: input.website ?? (domain ? `https://${domain}` : null),
    industry: input.industry || null,
    description: input.description || null,
    address: input.address || null,
    city: input.city || null,
    country: input.country || 'Colombia',
  };

  const existing = domain
    ? await app.prisma.prospect.findUnique({
        where: { organizationId_domain: { organizationId: input.organizationId, domain } },
      })
    : await app.prisma.prospect.findFirst({
        where: { organizationId: input.organizationId, domain: null, companyName: { equals: input.companyName.trim(), mode: 'insensitive' } },
      });

  if (existing) {
    const updated = await app.prisma.prospect.update({
      where: { id: existing.id },
      data: {
        // Solo se completan campos vacíos: la importación no sobrescribe datos ya investigados.
        companyName: existing.companyName || data.companyName,
        domain: existing.domain ?? domain,
        website: existing.website ?? data.website,
        industry: existing.industry ?? data.industry,
        description: existing.description ?? data.description,
        address: existing.address ?? data.address,
        city: existing.city ?? data.city,
        country: existing.country || data.country,
      },
    });
    return { prospect: updated, created: false };
  }

  const created = await app.prisma.prospect.create({ data });
  return { prospect: created, created: true };
}

export interface CsvImportResult {
  total: number;
  created: number;
  updated: number;
  failed: number;
  errors: Array<{ row: number; message: string }>;
  prospectIds: string[];
}

/** Importa prospects (y contactos opcionales) desde texto CSV. */
export async function importProspectsFromCsv(
  app: FastifyInstance,
  organizationId: string,
  csvText: string,
): Promise<CsvImportResult> {
  const rows = parseCsv(csvText);
  const result: CsvImportResult = {
    total: rows.length,
    created: 0,
    updated: 0,
    failed: 0,
    errors: [],
    prospectIds: [],
  };

  for (let index = 0; index < rows.length; index += 1) {
    const rowNumber = index + 2; // +1 por cabecera, +1 por índice 0
    const parsed = csvProspectRowSchema.safeParse(rows[index]);

    if (!parsed.success) {
      result.failed += 1;
      result.errors.push({
        row: rowNumber,
        message: parsed.error.issues.map((issue) => issue.message).join('; '),
      });
      continue;
    }

    const row: CsvProspectRow = parsed.data;

    try {
      const { prospect, created } = await upsertProspect(app, {
        organizationId,
        companyName: row.company_name,
        domain: row.domain || null,
        website: row.website || null,
        industry: row.industry || null,
        city: row.city || null,
        country: row.country || null,
      });

      if (created) result.created += 1;
      else result.updated += 1;
      result.prospectIds.push(prospect.id);

      if (row.email) {
        const existingContact = await app.prisma.contact.findFirst({
          where: { prospectId: prospect.id, email: row.email.toLowerCase() },
        });
        if (!existingContact) {
          await app.prisma.contact.create({
            data: {
              organizationId,
              prospectId: prospect.id,
              email: row.email.toLowerCase(),
              fullName: row.contact_name || null,
              jobTitle: row.job_title || null,
            },
          });
        }
      }
    } catch (error) {
      result.failed += 1;
      result.errors.push({
        row: rowNumber,
        message: error instanceof Error ? error.message : 'Error desconocido',
      });
    }
  }

  await app.prisma.activity.create({
    data: {
      organizationId,
      activityType: 'PROSPECT_IMPORTED',
      description: `Importación CSV: ${result.created} creados, ${result.updated} actualizados, ${result.failed} con error`,
      metadata: { total: result.total, created: result.created, updated: result.updated, failed: result.failed },
    },
  });

  return result;
}
