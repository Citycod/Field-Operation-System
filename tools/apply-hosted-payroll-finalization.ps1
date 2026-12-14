# Owner-approved single hosted migration. Backup must verify before the write.
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$settings = @{}
Get-Content -LiteralPath (Join-Path $taskRoot '.env') | ForEach-Object {
  if ($_ -match '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') { $settings[$Matches[1]] = $Matches[2].Trim('"', "'") }
}
$projectRef = $settings.SUPABASE_PROJECT_REF
$projectUrl = [uri]$settings.NEXT_PUBLIC_SUPABASE_URL
if (-not $projectRef -or $projectUrl.Host -ne "$projectRef.supabase.co" -or -not $settings.SUPABASE_DB_PASSWORD) {
  throw 'Hosted project reference, URL and database password must agree.'
}
$connection = "host=aws-1-eu-west-1.pooler.supabase.com port=5432 user=postgres.$projectRef dbname=postgres connect_timeout=8 sslmode=require"
$backupDirectory = Join-Path $env:LOCALAPPDATA 'Temp\fieldops-private-backups'
New-Item -ItemType Directory -Force -Path $backupDirectory | Out-Null
$backupName = 'pre-payroll-finalization-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.dump'
$backupPath = Join-Path $backupDirectory $backupName
$env:PGPASSWORD = $settings.SUPABASE_DB_PASSWORD
function Invoke-HostedSql([string]$sql) {
  $prior = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  $result = $sql | docker run --rm --pull=never --memory=128m --cpus=1 -i -e PGPASSWORD postgres:17 psql $connection -X -v ON_ERROR_STOP=1 -q -t -A -f - 2>&1
  $exitCode = $LASTEXITCODE; $ErrorActionPreference = $prior
  if ($exitCode -ne 0) { $result | Select-Object -Last 10; throw "Hosted SQL failed (exit $exitCode); transaction rolled back." }
  return $result
}
try {
  $versions = @(Invoke-HostedSql 'SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;') | Where-Object { $_ -match '^\d{14}$' }
  if (-not $versions.Count -or $versions[-1] -ne '20261213000000' -or $versions -contains '20261214000000') {
    throw 'Hosted migration history changed; finalization migration not applied.'
  }
  $prior = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  docker run --rm --pull=never --memory=256m --cpus=1 --mount "type=bind,source=$backupDirectory,target=/backups" -e PGPASSWORD postgres:17 pg_dump $connection -Fc --file "/backups/$backupName" 2>&1 | Out-Null
  $dumpExit = $LASTEXITCODE
  $ErrorActionPreference = $prior
  if ($dumpExit -ne 0 -or -not (Test-Path -LiteralPath $backupPath)) { throw 'Backup export failed; no migration applied.' }
  $listing = docker run --rm --pull=never --memory=128m --mount "type=bind,source=$backupDirectory,target=/backups,readonly" postgres:17 pg_restore --list "/backups/$backupName" 2>&1
  if ($LASTEXITCODE -ne 0 -or @($listing).Count -lt 10) { throw 'Backup archive verification failed; no migration applied.' }
  $backupFile = Get-Item -LiteralPath $backupPath
  if ($backupFile.Length -lt 10000) { throw 'Backup is unexpectedly small; no migration applied.' }
  $hash = (Get-FileHash -LiteralPath $backupPath -Algorithm SHA256).Hash
  Write-Output "BACKUP=$backupPath"
  Write-Output "BACKUP_BYTES=$($backupFile.Length)"
  Write-Output "BACKUP_SHA256=$hash"
  $source = Get-Content -LiteralPath (Join-Path $taskRoot 'supabase/migrations/20261214000000_payroll_finalization_safeguard.sql') -Raw -Encoding UTF8
  if ($source -notmatch '(?s)^.{0,200}BEGIN;' -or $source -notmatch '(?is)COMMIT;\s*$') { throw 'Unexpected migration wrapper; no migration applied.' }
  $body = [regex]::new('(?m)^BEGIN;\s*\r?\n').Replace($source, '', 1)
  $body = [regex]::Replace($body, '(?is)COMMIT;\s*$', '')
  $ledger = "INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES ('20261214000000','payroll_finalization_safeguard',NULL);"
  Invoke-HostedSql "BEGIN;`nSET LOCAL lock_timeout = '10s';`nSET LOCAL statement_timeout = '120s';`n$body`n$ledger`nCOMMIT;" | Out-Null
  $verification = @(Invoke-HostedSql "SELECT version FROM supabase_migrations.schema_migrations WHERE version='20261214000000'; SELECT to_regclass('public.payroll_payment_authorizations'); SELECT proname FROM pg_proc WHERE proname='payroll_finalize_write';")
  if ($verification -notcontains '20261214000000' -or $verification -notcontains 'payroll_payment_authorizations' -or $verification -notcontains 'payroll_finalize_write') {
    throw 'Migration applied but postflight object verification failed; manual inspection required.'
  }
  Write-Output 'HOSTED_FINALIZATION_MIGRATION_VERIFIED=20261214000000'
} finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
