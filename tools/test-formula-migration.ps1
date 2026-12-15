$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$name = 'field-formula-verify-' + [guid]::NewGuid().ToString('N').Substring(0, 10)
$started = $false
try {
  & docker run -d --name $name --memory 256m --cpus 1 --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=local-only-test postgres:17 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Failed to start the disposable PostgreSQL container.' }
  $started = $true
  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    & docker exec $name pg_isready -U postgres | Out-Null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Milliseconds 300
  }
  if (-not $ready) { throw 'Disposable PostgreSQL did not become ready.' }
  $files = @(
    'supabase/tests/formula_library_setup.sql',
    'supabase/migrations/20261213000000_reusable_formula_library.sql',
    'supabase/tests/formula_library.sql',
    'supabase/migrations/20261215000000_quickjs_formula_version_guard.sql',
    'supabase/tests/quickjs_formula_versions.sql'
  )
  foreach ($relative in $files) {
    $local = Join-Path $root $relative
    $target = '/tmp/' + [System.IO.Path]::GetFileName($local)
    & docker cp $local "${name}:$target"
    if ($LASTEXITCODE -ne 0) { throw "Failed to copy $relative into disposable PostgreSQL." }
    & docker exec $name psql -v ON_ERROR_STOP=1 -U postgres -d postgres -f $target
    if ($LASTEXITCODE -ne 0) { throw "SQL assertions failed in $relative." }
  }
} finally {
  if ($started) { & docker rm -f $name | Out-Null }
}
