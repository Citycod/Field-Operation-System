$ErrorActionPreference = 'Stop'
$testRoot = Split-Path -Parent $PSScriptRoot
$testName = 'field-payroll-service-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
$testNetwork = $testName + '-net'
$testPg = $testName + '-pg'
$testApi = $testName + '-api'
$pgId = $null
$apiId = $null
$testSecret = 'synthetic-payroll-integration-jwt-secret-2026-only'

function Invoke-TestSql([string]$sql) {
  $prior = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $output = $sql | docker exec -i $pgId psql -U postgres -v ON_ERROR_STOP=1 -q 2>&1
  $code = $LASTEXITCODE
  $ErrorActionPreference = $prior
  if ($code -ne 0) { $output | Select-Object -Last 30; throw "Isolated payroll SQL setup failed (psql exit $code)." }
}

try {
  docker network create $testNetwork | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Unable to create isolated payroll network.' }
  $pgId = (docker run --detach --pull=never --name $testPg --network $testNetwork --memory=256m --cpus=1 --tmpfs /var/lib/postgresql/data:rw,size=256m -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 -c shared_buffers=16MB -c max_connections=10).Trim()
  if ($LASTEXITCODE -ne 0 -or $pgId -notmatch '^[a-f0-9]{64}$') { throw 'Unable to start isolated PostgreSQL.' }
  $ready = $false
  for ($attempt = 0; $attempt -lt 50; $attempt++) {
    $ErrorActionPreference = 'Continue'
    docker exec $pgId psql -U postgres -d postgres -tAc 'SELECT 1' *> $null
    $ErrorActionPreference = 'Stop'
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Milliseconds 250
  }
  if (-not $ready) { throw 'Isolated PostgreSQL did not become ready.' }
  Invoke-TestSql (Get-Content -LiteralPath (Join-Path $testRoot 'supabase/tests/fixtures/payroll_platform.sql') -Raw -Encoding UTF8)
  $audit = Get-Content -LiteralPath (Join-Path $testRoot 'supabase/migrations/20261128000000_phase9_audit_log_coverage.sql') -Raw -Encoding UTF8
  $coreAudit = Get-Content -LiteralPath (Join-Path $testRoot 'supabase/migrations/20261112000000_stage5_tenant_management.sql') -Raw -Encoding UTF8
  $internalWriter = [regex]::Match($coreAudit, '(?s)CREATE OR REPLACE FUNCTION public.internal_record_audit_event\(.*?\$\$;').Value
  $sanitizer = [regex]::Match($audit, '(?s)CREATE OR REPLACE FUNCTION public.internal_sanitize_audit_metadata\(.*?\$\$;').Value
  $writer = [regex]::Match($audit, '(?s)CREATE OR REPLACE FUNCTION public.server_record_audit_event\(.*?\$\$;').Value
  if (-not $internalWriter -or -not $sanitizer -or -not $writer) { throw 'Existing audit definitions were not found.' }
  Invoke-TestSql ($internalWriter + "`n" + $sanitizer + "`n" + $writer + "`nREVOKE ALL ON FUNCTION public.server_record_audit_event(uuid,uuid,text,text,text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated; GRANT EXECUTE ON FUNCTION public.server_record_audit_event(uuid,uuid,text,text,text,uuid,text,jsonb) TO service_role;")
  foreach ($migration in @('20261210000000_payroll_foundation.sql','20261211000000_payroll_phase2_statutory_and_workflow.sql','20261212000000_payroll_phase3_monthly_statutory.sql')) {
    Invoke-TestSql (Get-Content -LiteralPath (Join-Path $testRoot "supabase/migrations/$migration") -Raw -Encoding UTF8)
  }
  Invoke-TestSql (Get-Content -LiteralPath (Join-Path $testRoot 'supabase/tests/fixtures/payroll_integration_seed.sql') -Raw -Encoding UTF8)
  $apiId = (docker run --detach --pull=never --name $testApi --network $testNetwork --memory=128m --cpus=1 -p 127.0.0.1::3000 -e "PGRST_DB_URI=postgres://postgres@${testPg}:5432/postgres" -e PGRST_DB_ANON_ROLE=anon -e PGRST_DB_SCHEMAS=public -e "PGRST_JWT_SECRET=$testSecret" postgrest/postgrest:v12.2.12).Trim()
  if ($LASTEXITCODE -ne 0 -or $apiId -notmatch '^[a-f0-9]{64}$') { throw 'Unable to start isolated PostgREST.' }
  $binding = docker port $apiId 3000/tcp
  if ($binding -notmatch '127\.0\.0\.1:(\d+)') { throw "Unexpected PostgREST binding: $binding" }
  $testPort = $Matches[1]
  $testUrl = "http://127.0.0.1:$testPort"
  $ready = $false
  for ($attempt = 0; $attempt -lt 50; $attempt++) {
    $code = curl.exe --silent --output NUL --write-out '%{http_code}' --max-time 2 $testUrl
    if ($code -match '^\d{3}$' -and $code -ne '000') { $ready = $true; break }
    Start-Sleep -Milliseconds 250
  }
  if (-not $ready) { throw 'Isolated PostgREST did not become ready.' }
  $env:PAYROLL_QA_URL = $testUrl
  $env:PAYROLL_QA_JWT_SECRET = $testSecret
  $node22Path = Join-Path $env:TEMP 'field-payroll-node-v22.24.0.exe'
  if (-not (Test-Path -LiteralPath $node22Path)) { throw 'Node.js v22.24.0 executable is unavailable.' }
  & $node22Path (Join-Path $testRoot 'tools/payroll-service-postgrest.cjs')
  if ($LASTEXITCODE -ne 0) { throw "Payroll service integration failed (Node exit $LASTEXITCODE)." }
} finally {
  Remove-Item Env:PAYROLL_QA_URL,Env:PAYROLL_QA_JWT_SECRET -ErrorAction SilentlyContinue
  if ($apiId -match '^[a-f0-9]{64}$' -and (docker inspect --format '{{.Id}} {{.Name}}' $apiId 2>$null) -eq "$apiId /$testApi") { docker rm --force $apiId | Out-Null }
  if ($pgId -match '^[a-f0-9]{64}$' -and (docker inspect --format '{{.Id}} {{.Name}}' $pgId 2>$null) -eq "$pgId /$testPg") { docker rm --force $pgId | Out-Null }
  if ((docker network inspect --format '{{.Name}}' $testNetwork 2>$null) -eq $testNetwork) { docker network rm $testNetwork | Out-Null }
  Write-Output 'Isolated payroll service integration containers and network removed.'
}
