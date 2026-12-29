/**
 * Parser mínimo y estricto de robots.txt.
 *
 * Se respeta el grupo de nuestro agente de usuario si existe; si no, el grupo `*`.
 * Se soportan `Disallow`, `Allow` (con comodines `*` y ancla `$`) y `Crawl-delay`.
 *
 * Nota: robots.txt indica la voluntad del operador del sitio para los rastreadores.
 * NO es una autorización legal ni sustituye a los términos de uso.
 */

export interface RobotsGroup {
  agents: string[];
  rules: Array<{ allow: boolean; path: string }>;
  crawlDelaySeconds: number | null;
}

export interface RobotsPolicy {
  groups: RobotsGroup[];
  sitemaps: string[];
}

/** Convierte una regla robots en expresión regular. */
function ruleToRegExp(path: string): RegExp {
  const escaped = path
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  const anchored = escaped.endsWith('\\$') ? `${escaped.slice(0, -2)}$` : `${escaped}.*`;
  return new RegExp(`^${anchored}`);
}

export function parseRobots(text: string): RobotsPolicy {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  let current: RobotsGroup | null = null;
  let lastWasAgent = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (line.length === 0) continue;

    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();

    if (field === 'user-agent') {
      // Varios User-agent seguidos forman el mismo grupo.
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelaySeconds: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }

    if (field === 'sitemap') {
      sitemaps.push(value);
      lastWasAgent = false;
      continue;
    }

    if (!current) continue;
    lastWasAgent = false;

    if (field === 'disallow' || field === 'allow') {
      // "Disallow:" vacío no restringe nada.
      if (value.length === 0) continue;
      current.rules.push({ allow: field === 'allow', path: value });
    } else if (field === 'crawl-delay') {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) current.crawlDelaySeconds = seconds;
    }
  }

  return { groups, sitemaps };
}

/** Grupo aplicable a un agente (por prefijo de nombre) o el grupo `*`. */
export function selectGroup(policy: RobotsPolicy, userAgent: string): RobotsGroup | null {
  const agent = userAgent.toLowerCase();
  const specific = policy.groups.find((group) => group.agents.some((name) => name !== '*' && agent.includes(name)));
  if (specific) return specific;
  return policy.groups.find((group) => group.agents.includes('*')) ?? null;
}

/**
 * Decide si se puede acceder a una ruta.
 * Ante empate gana la regla más específica (la más larga), como en el estándar de facto.
 */
export function isAllowed(policy: RobotsPolicy, path: string, userAgent: string): { allowed: boolean; reason?: string } {
  const group = selectGroup(policy, userAgent);
  if (!group || group.rules.length === 0) return { allowed: true };

  const matching = group.rules.filter((rule) => ruleToRegExp(rule.path).test(path));
  if (matching.length === 0) return { allowed: true };

  const best = matching.sort((a, b) => b.path.length - a.path.length)[0]!;
  return best.allow
    ? { allowed: true }
    : { allowed: false, reason: `robots.txt prohíbe ${best.path}` };
}

/** Retardo de cortesía indicado para el agente (segundos) o null. */
export function crawlDelay(policy: RobotsPolicy, userAgent: string): number | null {
  return selectGroup(policy, userAgent)?.crawlDelaySeconds ?? null;
}
