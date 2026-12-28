# Infraestructura local con Docker Compose (PostgreSQL + Redis).
# Uso:
#   pwsh infrastructure/scripts/start-infra.ps1
#   pwsh infrastructure/scripts/start-infra.ps1 -Migrate
#   pwsh infrastructure/scripts/start-infra.ps1 -IntegrationTests
#   pwsh infrastructure/scripts/start-infra.ps1 -Stop
param(
  [switch]$Migrate,
  [switch]$IntegrationTests,
  [switch]$Stop
)

$ErrorActionPreference = 'Stop'
$repoRoot = Resolve-Path (Join-Path $PSScriptRoot '../..')
Push-Location $repoRoot
try {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Error 'Docker no está instalado o no está en PATH. Instale Docker Desktop para levantar PostgreSQL y Redis.'
    return
  }

  if ($Stop) {
    docker compose down
    Write-Output 'Infraestructura detenida (los volúmenes de datos se conservan).'
    return
  }

  docker compose up -d

  Write-Output 'Esperando a que PostgreSQL y Redis estén saludables...'
  $deadline = (Get-Date).AddMinutes(2)
  while ((Get-Date) -lt $deadline) {
    $postgres = (docker inspect --format '{{.State.Health.Status}}' aisi-postgres 2>$null)
    $redis = (docker inspect --format '{{.State.Health.Status}}' aisi-redis 2>$null)
    if ($postgres -eq 'healthy' -and $redis -eq 'healthy') { break }
    Start-Sleep -Seconds 3
  }
  if ($postgres -ne 'healthy' -or $redis -ne 'healthy') {
    Write-Error "Los servicios no quedaron saludables (postgres=$postgres, redis=$redis). Revise 'docker compose logs'."
    return
  }
  Write-Output 'PostgreSQL y Redis están saludables.'

  if ($Migrate) {
    pnpm db:generate
    pnpm db:migrate
  }

  if ($IntegrationTests) {
    pnpm --filter @ai-sales/api test:integration
  }
}
finally {
  Pop-Location
}
