<#
.SYNOPSIS
  Installs (or updates) this project inside your own Google Apps Script project,
  without copying files by hand.

.DESCRIPTION
  Uses Google's official `clasp` CLI to:
    1. check prerequisites (Node.js + npx)
    2. sign you in to Google (only the first time)
    3. create a new Apps Script project - or reuse the one in .clasp.json
    4. upload every file from src/ (appsscript.json included)
    5. create a web app deployment and print its URL

  The script never stores credentials in this repository: `clasp login` writes
  ~/.clasprc.json on your machine, and .clasp.json (project id) is gitignored.

  Run it again any time to update an existing install - same as
  `clasp push` + a new deployment version.

.PARAMETER ScriptId
  Attach to an existing Apps Script project instead of creating a new one.
  Find it in the editor URL: script.google.com/home/projects/<SCRIPT_ID>/edit

.PARAMETER NoDeploy
  Upload files only; skip creating a deployment.

.PARAMETER DryRun
  Show what would happen and stop before changing anything.

.PARAMETER UseNoLocalhostLogin
  Sign in with the URL + code flow (useful on remote/SSH machines).

.EXAMPLE
  .\install-appsscript.ps1
  Creates a new project, uploads src/, deploys, prints the web app URL.

.EXAMPLE
  .\install-appsscript.ps1 -ScriptId 1AbCdEf... -DryRun
  Preview attaching to an existing project without uploading.
#>
[CmdletBinding()]
param(
  [string]$ScriptId = '',
  [switch]$NoDeploy,
  [switch]$DryRun,
  [switch]$UseNoLocalhostLogin,
  [string]$ClaspTag = '3.4.1'   # pinned to the version validated with this repo
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Src = Join-Path $Root 'src'
$ClaspFile = Join-Path $Root '.clasp.json'
$Required = @(
  '00_Core.gs', '01_SetupAndAuth.gs', '02_Providers.gs', '03_CoachEngine.gs',
  '04_AIRouter.gs', '05_CalendarRepo.gs', '06_Main.gs', '07_WebApp.gs',
  '99_Tests.gs', 'Index.html', 'appsscript.json'
)
$script:ClaspPrefix = @('--yes', "@google/clasp@$ClaspTag")

function Write-Step([string]$Message) { Write-Host "`n> $Message" -ForegroundColor Cyan }
function Write-Ok([string]$Message) { Write-Host "  OK  $Message" -ForegroundColor Green }
function Write-Warn2([string]$Message) { Write-Host "  !   $Message" -ForegroundColor Yellow }
function Write-Fail([string]$Message) { Write-Host "`nX  $Message" -ForegroundColor Red }

function Invoke-Clasp {
  param(
    [Parameter(Mandatory = $true)][string[]]$Arguments,
    [switch]$Capture,
    [switch]$AllowFailure
  )
  $all = $script:ClaspPrefix + $Arguments
  if ($Capture) {
    $output = & npx @all 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0 -and -not $AllowFailure) {
      throw "clasp $($Arguments -join ' ') failed (exit $LASTEXITCODE):`n$output"
    }
    return $output
  }
  & npx @all
  if ($LASTEXITCODE -ne 0 -and -not $AllowFailure) {
    throw "clasp $($Arguments -join ' ') failed (exit $LASTEXITCODE)."
  }
}

function Get-AppVersion {
  $core = Join-Path $Src '00_Core.gs'
  if (-not (Test-Path $core)) { return '0.0.0' }
  $match = Select-String -Path $core -Pattern "APP_VERSION\s*=\s*'([^']+)'" | Select-Object -First 1
  if ($match -and $match.Matches.Count -gt 0) { return $match.Matches[0].Groups[1].Value }
  return '0.0.0'
}

function Test-CommandExists([string]$Name) {
  $cmd = Get-Command $Name -ErrorAction SilentlyContinue
  return [bool]$cmd
}

try {
  Write-Host "`nAI Adaptive Training Coach - Apps Script installer" -ForegroundColor White
  Write-Host "  project: $Root" -ForegroundColor DarkGray
  $version = Get-AppVersion
  Write-Host "  version: $version  |  clasp: @google/clasp@$ClaspTag" -ForegroundColor DarkGray
  if ($DryRun) { Write-Warn2 'DRY RUN - nothing will be uploaded or deployed.' }

  # 1. Source files ---------------------------------------------------------
  Write-Step 'Checking src/ files'
  if (-not (Test-Path $Src)) { throw "src/ folder not found next to this script ($Src)." }
  $missing = @($Required | Where-Object { -not (Test-Path (Join-Path $Src $_)) })
  if ($missing.Count -gt 0) { throw "Missing file(s) in src/: $($missing -join ', '). Copy the full repository." }
  Write-Ok "$($Required.Count)/$($Required.Count) files present"

  # 2. Prerequisites --------------------------------------------------------
  Write-Step 'Checking prerequisites'
  if (-not (Test-CommandExists 'node')) {
    throw 'Node.js is required (clasp runs on Node). Install the LTS from https://nodejs.org and re-run.'
  }
  $nodeVersion = (& node --version).Trim()
  Write-Ok "Node $nodeVersion"
  if (-not (Test-CommandExists 'npx')) { throw 'npx was not found. Reinstall Node.js (it bundles npx).' }
  Write-Ok 'npx available'

  # 3. Google sign-in -------------------------------------------------------
  Write-Step 'Checking Google sign-in (clasp)'
  $creds = Join-Path $env:USERPROFILE '.clasprc.json'
  if (Test-Path $creds) {
    Write-Ok "Already signed in ($creds)"
  } elseif ($DryRun) {
    Write-Warn2 'Not signed in yet - the real run would open a browser to sign in.'
  } else {
    Write-Warn2 'No clasp credentials found - starting sign-in.'
    Write-Host '  If the browser flow fails, re-run with -UseNoLocalhostLogin.' -ForegroundColor DarkGray
    if ($UseNoLocalhostLogin) { Invoke-Clasp @('login', '--no-localhost') } else { Invoke-Clasp @('login') }
    if (-not (Test-Path $creds)) { throw 'Sign-in did not produce credentials. Check the browser step and try again.' }
    Write-Ok 'Signed in'
  }

  # 4. Resolve the Script ID ------------------------------------------------
  Write-Step 'Resolving Apps Script project'
  $existingId = $null
  if (Test-Path $ClaspFile) {
    try { $existingId = (Get-Content $ClaspFile -Raw | ConvertFrom-Json).scriptId } catch { $existingId = $null }
  }

  if ($ScriptId) {
    if ($ScriptId -notmatch '^[A-Za-z0-9_-]{20,}$') { throw "ScriptId looks invalid: '$ScriptId'." }
    Write-Ok "Using ScriptId from -ScriptId ($ScriptId)"
  } elseif ($existingId) {
    $ScriptId = $existingId
    Write-Ok "Reusing .clasp.json ($existingId) - this will UPDATE that project"
  } elseif ($DryRun) {
    Write-Warn2 'No .clasp.json yet - the real run would create a new Apps Script project.'
    $ScriptId = '<new project will be created>'
  } else {
    $temp = Join-Path $env:TEMP ("coach-create-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $temp | Out-Null
    try {
      Push-Location $temp
      Write-Host '  Creating a new Apps Script project...' -ForegroundColor DarkGray
      Invoke-Clasp @('create', '--type', 'standalone', '--title', 'AI Adaptive Training Coach')
      $created = Get-Content (Join-Path $temp '.clasp.json') -Raw | ConvertFrom-Json
      $ScriptId = $created.scriptId
    } catch {
      throw @"
Could not create an Apps Script project.
  Most common cause: the Apps Script API is disabled for your account.
  Enable it once at https://script.google.com/home/usersettings, wait ~1 minute, then re-run.
  Alternatively create a blank project at https://script.google.com/home and re-run with:
    .\install-appsscript.ps1 -ScriptId <ID>
Underlying error: $($_.Exception.Message)
"@
    } finally {
      Pop-Location
      Remove-Item -Recurse -Force $temp -ErrorAction SilentlyContinue
    }
    Write-Ok "Created project $ScriptId"
  }

  # 5. Write .clasp.json ----------------------------------------------------
  Write-Step 'Writing .clasp.json (gitignored)'
  $config = @{ scriptId = $ScriptId; rootDir = 'src' } | ConvertTo-Json
  if ($DryRun) {
    Write-Ok "Would write: $($config -replace "`r?`n", ' ')"
  } else {
    [System.IO.File]::WriteAllText($ClaspFile, $config + "`n", (New-Object System.Text.UTF8Encoding($false)))
    Write-Ok '.clasp.json written (rootDir = src)'
  }
  $gitignore = Join-Path $Root '.gitignore'
  if ((Test-Path $gitignore) -and -not (Select-String -Path $gitignore -Pattern '^\.clasp\.json$' -Quiet)) {
    Write-Warn2 '.gitignore does not ignore .clasp.json - add it before committing.'
  }

  # 6. Upload ---------------------------------------------------------------
  Write-Step 'Uploading src/ to Apps Script'
  if ($DryRun) {
    Write-Ok "Would run: npx @google/clasp@$ClaspTag push -f (project $ScriptId)"
  } else {
    Invoke-Clasp @('push', '-f')
    Write-Ok 'Files uploaded'
  }

  # 7. Deploy ---------------------------------------------------------------
  $url = $null
  if ($NoDeploy) {
    Write-Step 'Skipping deployment (-NoDeploy)'
  } else {
    Write-Step "Creating web app deployment (v$version)"
    if ($DryRun) {
      Write-Ok "Would run: npx @google/clasp@$ClaspTag version `"v$version`""
      Write-Ok "Would run: npx @google/clasp@$ClaspTag deploy --versionNumber <n> --description `"v$version`""
    } else {
      $versionOut = ''
      try { $versionOut = Invoke-Clasp @('version', "v$version") -Capture } catch { Write-Warn2 'Could not create an explicit version; deploying HEAD instead.' }
      $versionMatch = [regex]::Match($versionOut, 'Created version (\d+)')
      $deployArgs = @('deploy', '--description', "v$version")
      if ($versionMatch.Success) { $deployArgs += @('--versionNumber', $versionMatch.Groups[1].Value) }
      $deployOut = Invoke-Clasp $deployArgs -Capture
      Write-Ok 'Deployment created'

      Write-Step 'Looking up the web app URL'
      $deploymentMatch = [regex]::Match($deployOut, '(AKfyc[A-Za-z0-9_-]{20,})')
      if ($deploymentMatch.Success) {
        $url = "https://script.google.com/macros/s/$($deploymentMatch.Groups[1].Value)/exec"
        Write-Ok "Web app URL: $url"
      } else {
        $list = ''
        try { $list = Invoke-Clasp @('deployments') -Capture } catch {
          try { $list = Invoke-Clasp @('list-deployments') -Capture } catch { $list = '' }
        }
        $candidates = @()
        foreach ($line in ($list -split "`r?`n")) {
          $m = [regex]::Match($line, '^-\s+(?<id>[A-Za-z0-9_-]{30,})\s+@(?<ver>\S+)(?:\s+-\s+(?<desc>.+))?$')
          if ($m.Success -and $m.Groups['ver'].Value -ne 'HEAD') {
            $candidates += [pscustomobject]@{
              Id   = $m.Groups['id'].Value
              Desc = $m.Groups['desc'].Value
              Url  = "https://script.google.com/macros/s/$($m.Groups['id'].Value)/exec"
            }
          }
        }
        $preferred = $candidates | Where-Object { $_.Desc -match "v$([regex]::Escape($version))" } | Select-Object -Last 1
        if (-not $preferred) { $preferred = $candidates | Select-Object -Last 1 }
        if ($preferred) { $url = $preferred.Url; Write-Ok "Web app URL: $url" }
        else { Write-Warn2 'Could not read the deployment URL automatically - open the project and use Deploy > Manage deployments.' }
      }
    }
  }

  # 8. Next steps -----------------------------------------------------------
  Write-Host "`nDone." -ForegroundColor Green
  if ($url) { Write-Host "  Open your coach: $url" -ForegroundColor White }
  Write-Host @"
  Project editor:  https://script.google.com/home/projects/$ScriptId/edit
  First run inside the app:
    1. API Connections -> save Gemini key + Strava client id/secret
    2. Connect Strava (copy the localhost URL back into the app)
    3. Dashboard -> Verify Setup -> Generate 14-Day Plan -> Enable 10 PM Auto-Sync

  Re-running this script later updates the same project (push + new deployment).
  To keep the same URL when updating, deploy from the editor:
    Deploy > Manage deployments > pencil > Version: New version > Deploy
"@ -ForegroundColor DarkGray

  if ($DryRun) { Write-Host "DRY RUN complete - nothing was changed.`n" -ForegroundColor Yellow }
  exit 0
} catch {
  Write-Fail $_.Exception.Message
  Write-Host "`nNeed help? See README.md -> Step 5/Step 6, or Troubleshooting." -ForegroundColor DarkGray
  exit 1
}
