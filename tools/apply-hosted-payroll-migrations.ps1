# Apply only the six reviewed, pending repository migrations to the configured
# hosted project. Each migration and its ledger entry share one transaction.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$settings = @{}
Get-Content -LiteralPath (Join-Path $root '.env') | ForEach-Object {
  if ($_ -match '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
    $settings[$Matches[1]] = $Matches[2].Trim('"', "'")
  }
}
$ref = $settings.SUPABASE_PROJECT_REF
$url = [uri]$settings.NEXT_PUBLIC_SUPABASE_URL
if (-not $ref -or $url.Host -ne "$ref.supabase.co" -or -not $settings.SUPABASE_DB_PASSWORD) {
  throw 'Hosted project reference, URL and database password must agree.'
}
$connection = "host=aws-1-eu-west-1.pooler.supabase.com port=5432 user=postgres.$ref dbname=postgres connect_timeout=8 sslmode=require"
$migrationNames = @(
  '20261126000000_workflow_approval_runtime.sql',
  '20261128000000_phase9_audit_log_coverage.sql',
  '20261202000000_phase9_public_submission_atomic_rpc.sql',
  '20261210000000_payroll_foundation.sql',
  '20261211000000_payroll_phase2_statutory_and_workflow.sql',
  '20261212000000_payroll_phase3_monthly_statutory.sql'
)
function Invoke-HostedSql([string]$sql) {
  $prior = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $result = $sql | docker run --rm --pull=never --memory=128m --cpus=1 -i -e PGPASSWORD postgres:17 psql $connection -X -v ON_ERROR_STOP=1 -q -t -A -f - 2>&1
  $exit = $LASTEXITCODE
  $ErrorActionPreference = $prior
  if ($exit -ne 0) {
    $result | Select-Object -Last 25
    throw "Hosted SQL failed with exit code $exit. This transaction was rolled back."
  }
  return $result
}
$env:PGPASSWORD = $settings.SUPABASE_DB_PASSWORD
try {
  $current = @(Invoke-HostedSql "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;") | Where-Object { $_ -match '^\d{14}$' }
  if ($current.Count -ne 12 -or $current[-1] -ne '20261113090000') {
    throw 'Hosted migration history changed since preflight; no migrations applied.'
  }
  foreach ($file in $migrationNames) {
    $version = $file.Substring(0, 14)
    $name = $file.Substring(15, $file.Length - 19)
    $path = Join-Path $root "supabase/migrations/$file"
    $source = Get-Content -LiteralPath $path -Raw -Encoding UTF8
    if ($source -notmatch '(?s)^.{0,200}Migration:|(?s)^.{0,200}BEGIN;') {
      throw "Unexpected migration header: $file"
    }
    # The payroll migrations contain their own outer BEGIN/COMMIT; strip only
    # those wrappers so the ledger insert stays inside the same transaction.
    $body = [regex]::new('(?m)^BEGIN;\s*\r?\n').Replace($source, '', 1)
    $body = [regex]::Replace($body, '(?is)COMMIT;\s*$', '')
    $ledger = "INSERT INTO supabase_migrations.schema_migrations(version,name,statements) VALUES ('$version','$name',NULL);"
    $sql = "BEGIN;`nSET LOCAL lock_timeout = '10s';`nSET LOCAL statement_timeout = '120s';`n$body`n$ledger`nCOMMIT;"
    Invoke-HostedSql $sql | Out-Null
    Write-Output "APPLIED=$version"
  }
  $final = @(Invoke-HostedSql "SELECT version FROM supabase_migrations.schema_migrations WHERE version >= '20261126000000' ORDER BY version;") | Where-Object { $_ -match '^\d{14}$' }
  if ($final.Count -ne 6) { throw 'Hosted migration ledger does not contain all six expected versions.' }
  Write-Output 'HOSTED_MIGRATIONS_VERIFIED=6'
} finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}
