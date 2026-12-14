$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
$qaName = 'field-payroll-qa-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
$qaId = $null
function Invoke-PayrollTestSql([string]$sql) {
  $previousErrorActionPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $commandOutput = $sql | docker exec -i $qaId psql -U postgres -v ON_ERROR_STOP=1 -q -o /tmp/payroll-qa-output.txt 2>&1
  $commandExitCode = $LASTEXITCODE
  $ErrorActionPreference = $previousErrorActionPreference
  if ($commandExitCode -ne 0) {
    $commandOutput | Select-Object -Last 40
    throw "Payroll database verification failed (psql exit $commandExitCode)."
  }
}
try {
  # Cached image only: no download, networking, exposed ports or host data mounts.
  $qaId = (docker run --detach --pull=never --name $qaName --network none --memory=256m --cpus=1 --tmpfs /var/lib/postgresql/data:rw,size=256m -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 -c shared_buffers=16MB -c max_connections=10).Trim()
  if ($LASTEXITCODE -ne 0 -or $qaId -notmatch '^[a-f0-9]{64}$') { throw 'Unable to create isolated PostgreSQL test container.' }
  $ready = $false
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    docker exec $qaId pg_isready -U postgres *> $null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Milliseconds 250
  }
  if (-not $ready) { throw 'Isolated PostgreSQL did not become ready.' }
  Invoke-PayrollTestSql (Get-Content -LiteralPath (Join-Path $taskRoot 'supabase/tests/fixtures/payroll_platform.sql') -Raw -Encoding UTF8)
  $audit = Get-Content -LiteralPath (Join-Path $taskRoot 'supabase/migrations/20261128000000_phase9_audit_log_coverage.sql') -Raw -Encoding UTF8
  $coreAudit = Get-Content -LiteralPath (Join-Path $taskRoot 'supabase/migrations/20261112000000_stage5_tenant_management.sql') -Raw -Encoding UTF8
  $internalWriter = [regex]::Match($coreAudit, '(?s)CREATE OR REPLACE FUNCTION public.internal_record_audit_event\(.*?\$\$;').Value
  $sanitizer = [regex]::Match($audit, '(?s)CREATE OR REPLACE FUNCTION public.internal_sanitize_audit_metadata\(.*?\$\$;').Value
  $writer = [regex]::Match($audit, '(?s)CREATE OR REPLACE FUNCTION public.server_record_audit_event\(.*?\$\$;').Value
  if (-not $internalWriter -or -not $sanitizer -or -not $writer) { throw 'Existing audit definitions not found; refusing a substitute.' }
  Invoke-PayrollTestSql ($internalWriter + "`n" + $sanitizer + "`n" + $writer + "`nREVOKE ALL ON FUNCTION public.server_record_audit_event(uuid,uuid,text,text,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.server_record_audit_event(uuid,uuid,text,text,text,uuid,text,jsonb) TO service_role;")
  Invoke-PayrollTestSql (Get-Content -LiteralPath (Join-Path $taskRoot 'supabase/migrations/20261210000000_payroll_foundation.sql') -Raw -Encoding UTF8)
  Invoke-PayrollTestSql (Get-Content -LiteralPath (Join-Path $taskRoot 'supabase/migrations/20261211000000_payroll_phase2_statutory_and_workflow.sql') -Raw -Encoding UTF8)
  Invoke-PayrollTestSql (Get-Content -LiteralPath (Join-Path $taskRoot 'supabase/migrations/20261212000000_payroll_phase3_monthly_statutory.sql') -Raw -Encoding UTF8)
  Invoke-PayrollTestSql (Get-Content -LiteralPath (Join-Path $taskRoot 'supabase/tests/payroll_foundation.sql') -Raw -Encoding UTF8)
  Write-Output 'Phase 1 SQL assertions:'
  docker exec $qaId tail -n 5 /tmp/payroll-qa-output.txt
  Invoke-PayrollTestSql (Get-Content -LiteralPath (Join-Path $taskRoot 'supabase/tests/payroll_phase2.sql') -Raw -Encoding UTF8)
  Write-Output 'Phase 2 SQL assertions:'
  docker exec $qaId tail -n 5 /tmp/payroll-qa-output.txt
  Invoke-PayrollTestSql (Get-Content -LiteralPath (Join-Path $taskRoot 'supabase/migrations/20261214000000_payroll_finalization_safeguard.sql') -Raw -Encoding UTF8)
  Invoke-PayrollTestSql (Get-Content -LiteralPath (Join-Path $taskRoot 'supabase/tests/payroll_phase3.sql') -Raw -Encoding UTF8)
  Write-Output 'Phase 3 SQL assertions:'
  docker exec $qaId tail -n 5 /tmp/payroll-qa-output.txt
  docker exec $qaId psql -U postgres -Atc 'select version();'
} finally {
  if ($qaId -match '^[a-f0-9]{64}$') {
    $actual = docker inspect --format '{{.Id}} {{.Name}}' $qaId
    if ($actual -eq "$qaId /$qaName") {
      docker rm --force $qaId | Out-Null
      if ($LASTEXITCODE -ne 0) { throw "Cleanup failed for isolated container $qaName" }
      Write-Output 'Isolated payroll test container removed.'
    } else { throw 'Unexpected container identity; cleanup refused.' }
  }
}
