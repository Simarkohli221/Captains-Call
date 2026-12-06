<#
.SYNOPSIS
  Creates the Captain's Call PostgreSQL role and databases on a local server
  and writes the connection settings into backend/.env.

.DESCRIPTION
  Wraps scripts/create-role-and-databases.sql. You will be prompted for:
    1. a NEW password for the application role (unless -AppPassword is given), and
    2. the EXISTING superuser password (by psql itself, if the server requires one).

  Safety:
    - Existing databases are never dropped or modified; they are only created if missing.
    - If the application role already exists, its password is reset to the one you enter.
    - The password is never printed and never placed on a command line: it reaches
      psql through a process-local environment variable and is written only to
      backend/.env, which is git-ignored. An existing backend/.env is backed up first.

  Pass -PrintOnly to print the DATABASE_URL lines instead of writing backend/.env.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\backend\scripts\setup-local-db.ps1
#>
[CmdletBinding()]
param(
  [string]$PsqlPath = 'C:\Program Files\PostgreSQL\18\bin\psql.exe',
  [string]$DbHost = 'localhost',
  [int]$Port = 5432,
  [string]$SuperUser = 'postgres',
  [string]$AppRole = 'captains_call',
  [string]$AppDatabase = 'captains_call',
  [string]$TestDatabase = 'captains_call_test',
  [SecureString]$AppPassword,
  [switch]$PrintOnly
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path $PsqlPath)) {
  $found = Get-Command psql -ErrorAction SilentlyContinue
  if (-not $found) { throw "psql not found at '$PsqlPath' or on PATH. Pass -PsqlPath." }
  $PsqlPath = $found.Source
}

if (-not $AppPassword) {
  $AppPassword = Read-Host -AsSecureString "New password for application role '$AppRole'"
  $confirm = Read-Host -AsSecureString 'Confirm the new password'
  $toPlain = { param($s) [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)) }
  if ((& $toPlain $AppPassword) -cne (& $toPlain $confirm)) { throw 'Passwords do not match. Nothing was changed.' }
}
$plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
  [Runtime.InteropServices.Marshal]::SecureStringToBSTR($AppPassword))
if ([string]::IsNullOrWhiteSpace($plainPassword)) { throw 'Application role password must not be empty.' }
if ($plainPassword.Length -lt 12) { throw 'Use a password of at least 12 characters. Nothing was changed.' }

$sqlFile = Join-Path $PSScriptRoot 'create-role-and-databases.sql'
Write-Host "Connecting to ${DbHost}:${Port} as superuser '$SuperUser' (psql will prompt for its password)..."

$env:CC_APP_PASSWORD = $plainPassword
try {
  & $PsqlPath -h $DbHost -p $Port -U $SuperUser -d postgres `
    -v ON_ERROR_STOP=1 `
    -v "app_role=$AppRole" -v "app_db=$AppDatabase" -v "test_db=$TestDatabase" `
    -f $sqlFile
  $psqlExit = $LASTEXITCODE
} finally {
  Remove-Item Env:CC_APP_PASSWORD -ErrorAction SilentlyContinue
}
if ($psqlExit -ne 0) { throw "psql exited with code $psqlExit. backend/.env was not changed." }

$encoded = [Uri]::EscapeDataString($plainPassword)
$databaseUrl = "postgres://${AppRole}:${encoded}@${DbHost}:${Port}/${AppDatabase}"
$testDatabaseUrl = "postgres://${AppRole}:${encoded}@${DbHost}:${Port}/${TestDatabase}"

if ($PrintOnly) {
  Write-Host ''
  Write-Host 'Done. Add these lines to backend/.env:' -ForegroundColor Green
  Write-Host "DATABASE_URL=$databaseUrl"
  Write-Host "TEST_DATABASE_URL=$testDatabaseUrl"
  return
}

# ── Write backend/.env (create from .env.example if missing) ────────────────
$backendDir = Split-Path $PSScriptRoot -Parent
$envPath = Join-Path $backendDir '.env'
$examplePath = Join-Path $backendDir '.env.example'

if (Test-Path $envPath) {
  $backupPath = "$envPath.backup-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
  Copy-Item $envPath $backupPath
  Write-Host "Backed up existing backend/.env to $(Split-Path $backupPath -Leaf) (git-ignored)."
  $lines = [IO.File]::ReadAllLines($envPath)
} else {
  $lines = [IO.File]::ReadAllLines($examplePath)
}

$settings = [ordered]@{ DATABASE_URL = $databaseUrl; TEST_DATABASE_URL = $testDatabaseUrl }
$output = New-Object System.Collections.Generic.List[string]
$written = @{}
foreach ($line in $lines) {
  $match = [regex]::Match($line, '^\s*([A-Z_][A-Z0-9_]*)\s*=')
  if ($match.Success -and $settings.Contains($match.Groups[1].Value)) {
    $key = $match.Groups[1].Value
    $output.Add("$key=$($settings[$key])")
    $written[$key] = $true
  } else {
    $output.Add($line)
  }
}
foreach ($key in $settings.Keys) {
  if (-not $written.ContainsKey($key)) { $output.Add("$key=$($settings[$key])") }
}

# UTF-8 without BOM: a BOM would corrupt the first variable name for Node's --env-file.
[IO.File]::WriteAllText($envPath, ($output -join "`n") + "`n", (New-Object System.Text.UTF8Encoding($false)))

Write-Host ''
Write-Host 'Done. backend/.env now contains (password hidden):' -ForegroundColor Green
Write-Host "DATABASE_URL=postgres://${AppRole}:***@${DbHost}:${Port}/${AppDatabase}"
Write-Host "TEST_DATABASE_URL=postgres://${AppRole}:***@${DbHost}:${Port}/${TestDatabase}"
Write-Host ''
Write-Host 'Next: npm run db:migrate -w backend'
