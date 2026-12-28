import type { ResearchContext, ResearchSourceInput, ResearchSourceProvider } from './types.js';

const MOCK_PAGES = [
  { path: '', topic: 'sitio principal' },
  { path: '/nosotros', topic: 'quiénes somos' },
  { path: '/productos', topic: 'productos y servicios' },
] as const;

/**
 * Proveedor simulado y determinista para desarrollo y pruebas: no usa red.
 * Genera 2 o 3 fuentes COMPANY_WEBSITE con contenido plausible marcado como simulado.
 */
export class MockResearchProvider implements ResearchSourceProvider {
  readonly id = 'mock';
  readonly requiresApiKey = false;
  readonly enabledByDefault = true;

  isConfigured(): boolean {
    return true;
  }

  async collect(ctx: ResearchContext): Promise<ResearchSourceInput[]> {
    const retrievedAt = new Date().toISOString();
    const company = ctx.prospect.companyName;
    const industry = ctx.prospect.industry ?? 'servicios';
    const location =
      [ctx.prospect.city, ctx.prospect.country].filter((part) => Boolean(part)).join(', ') || 'no indicada';
    const website = ctx.prospect.domain ? `https://${ctx.prospect.domain}` : null;
    const count = Math.min(MOCK_PAGES.length, Math.max(0, ctx.config.maxSources), website ? 3 : 2);

    return MOCK_PAGES.slice(0, count).map(
      (page) =>
        ({
          kind: 'COMPANY_WEBSITE',
          url: website ? `${website}${page.path}` : null,
          title: `${company} — ${page.topic}`,
          content: [
            `Contenido simulado de ${company} (${page.topic}).`,
            `Sector: ${industry}. Ubicación: ${location}.`,
            `Este texto lo genera MockResearchProvider sin acceso a la red: no proviene de ${website ?? 'ningún sitio real'}.`,
            'Se usa solo para desarrollo y pruebas del pipeline.',
          ].join('\n'),
          retrievedAt,
          providerId: this.id,
          metadata: { origin: 'mock', simulated: true, page: page.topic },
        }) satisfies ResearchSourceInput,
    );
  }
}
