#!/usr/bin/env bash
# Infraestructura local con Docker Compose (PostgreSQL + Redis).
# Uso:
#   bash infrastructure/scripts/start-infra.sh
#   bash infrastructure/scripts/start-infra.sh --migrate
#   bash infrastructure/scripts/start-infra.sh --integration-tests
#   bash infrastructure/scripts/start-infra.sh --stop
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

MIGRATE=false
INTEGRATION=false
for arg in "$@"; do
  case "$arg" in
    --migrate) MIGRATE=true ;;
    --integration-tests) INTEGRATION=true ;;
    --stop) docker compose down; echo "Infraestructura detenida (los volúmenes de datos se conservan)."; exit 0 ;;
    *) echo "Argumento desconocido: $arg" >&2; exit 2 ;;
  esac
done

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker no está instalado o no está en PATH." >&2
  exit 1
fi

docker compose up -d

echo "Esperando a que PostgreSQL y Redis estén saludables..."
for _ in $(seq 1 40); do
  POSTGRES="$(docker inspect --format '{{.State.Health.Status}}' aisi-postgres 2>/dev/null || echo unknown)"
  REDIS="$(docker inspect --format '{{.State.Health.Status}}' aisi-redis 2>/dev/null || echo unknown)"
  if [ "$POSTGRES" = "healthy" ] && [ "$REDIS" = "healthy" ]; then
    break
  fi
  sleep 3
done

if [ "${POSTGRES:-}" != "healthy" ] || [ "${REDIS:-}" != "healthy" ]; then
  echo "Los servicios no quedaron saludables (postgres=$POSTGRES, redis=$REDIS). Revise 'docker compose logs'." >&2
  exit 1
fi
echo "PostgreSQL y Redis están saludables."

if [ "$MIGRATE" = true ]; then
  pnpm db:generate
  pnpm db:migrate
fi

if [ "$INTEGRATION" = true ]; then
  pnpm --filter @ai-sales/api test:integration
fi
