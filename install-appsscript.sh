#!/usr/bin/env bash
# Installs (or updates) this project inside your own Google Apps Script project
# using Google's official clasp CLI. No manual file copying.
#
#   ./install-appsscript.sh                 create a new project, upload, deploy
#   ./install-appsscript.sh --dry-run       show what would happen
#   ./install-appsscript.sh --script-id ID  attach to an existing project
#   ./install-appsscript.sh --no-deploy     upload files only
#   ./install-appsscript.sh --no-localhost-login   remote/SSH sign-in flow
#
# Credentials are written to ~/.clasprc.json (never in this repo).
# .clasp.json holds the project id and is gitignored.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$ROOT/src"
CLASP_FILE="$ROOT/.clasp.json"
CLASP_TAG="${CLASP_TAG:-3.4.1}"   # pinned to the version validated with this repo
SCRIPT_ID=""
NO_DEPLOY=0
DRY_RUN=0
NO_LOCALHOST=0

REQUIRED=(
  00_Core.gs 01_SetupAndAuth.gs 02_Providers.gs 03_CoachEngine.gs
  04_AIRouter.gs 05_CalendarRepo.gs 06_Main.gs 07_WebApp.gs
  99_Tests.gs Index.html appsscript.json
)

step() { printf '\n> %s\n' "$1"; }
ok()   { printf '  OK  %s\n' "$1"; }
warn() { printf '  !   %s\n' "$1"; }
fail() { printf '\nX  %s\n' "$1" >&2; }

usage() {
  sed -n '2,14p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit "${1:-0}"
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --script-id) SCRIPT_ID="${2:-}"; shift 2 ;;
    --no-deploy) NO_DEPLOY=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --no-localhost-login) NO_LOCALHOST=1; shift ;;
    -h|--help) usage 0 ;;
    *) fail "Unknown option: $1"; usage 1 ;;
  esac
done

clasp() { npx --yes "@google/clasp@$CLASP_TAG" "$@"; }

app_version() {
  grep -oE "APP_VERSION = '[^']+'" "$SRC/00_Core.gs" 2>/dev/null \
    | head -1 | sed -E "s/.*'([^']+)'.*/\1/" || echo "0.0.0"
}

main() {
  printf '\nAI Adaptive Training Coach - Apps Script installer\n'
  printf '  project: %s\n' "$ROOT"
  local version
  version="$(app_version)"
  [[ -n "$version" ]] || version="0.0.0"
  printf '  version: %s  |  clasp: @google/clasp@%s\n' "$version" "$CLASP_TAG"
  [[ "$DRY_RUN" == "1" ]] && warn 'DRY RUN - nothing will be uploaded or deployed.'

  # 1. Source files
  step 'Checking src/ files'
  [[ -d "$SRC" ]] || { fail "src/ folder not found ($SRC)"; exit 1; }
  local missing=()
  for f in "${REQUIRED[@]}"; do [[ -f "$SRC/$f" ]] || missing+=("$f"); done
  if [[ ${#missing[@]} -gt 0 ]]; then
    fail "Missing file(s) in src/: ${missing[*]}"; exit 1
  fi
  ok "${#REQUIRED[@]}/${#REQUIRED[@]} files present"

  # 2. Prerequisites
  step 'Checking prerequisites'
  command -v node >/dev/null 2>&1 || { fail 'Node.js is required. Install the LTS from https://nodejs.org'; exit 1; }
  ok "Node $(node --version)"
  command -v npx >/dev/null 2>&1 || { fail 'npx not found. Reinstall Node.js.'; exit 1; }
  ok 'npx available'

  # 3. Sign-in
  step 'Checking Google sign-in (clasp)'
  local creds="$HOME/.clasprc.json"
  if [[ -f "$creds" ]]; then
    ok "Already signed in ($creds)"
  elif [[ "$DRY_RUN" == "1" ]]; then
    warn 'Not signed in yet - the real run would open a browser to sign in.'
  else
    warn 'No clasp credentials found - starting sign-in.'
    if [[ "$NO_LOCALHOST" == "1" ]]; then clasp login --no-localhost; else clasp login; fi
    [[ -f "$creds" ]] || { fail 'Sign-in did not produce credentials.'; exit 1; }
    ok 'Signed in'
  fi

  # 4. Resolve Script ID
  step 'Resolving Apps Script project'
  local existing=""
  if [[ -f "$CLASP_FILE" ]]; then
    existing="$(node -e "try{process.stdout.write(require('$CLASP_FILE').scriptId||'')}catch(e){}" 2>/dev/null || true)"
  fi

  if [[ -n "$SCRIPT_ID" ]]; then
    [[ "$SCRIPT_ID" =~ ^[A-Za-z0-9_-]{20,}$ ]] || { fail "ScriptId looks invalid: $SCRIPT_ID"; exit 1; }
    ok "Using --script-id ($SCRIPT_ID)"
  elif [[ -n "$existing" ]]; then
    SCRIPT_ID="$existing"
    ok "Reusing .clasp.json ($SCRIPT_ID) - this will UPDATE that project"
  elif [[ "$DRY_RUN" == "1" ]]; then
    warn 'No .clasp.json yet - the real run would create a new Apps Script project.'
    SCRIPT_ID='<new-project>'
  else
    local tmp
    tmp="$(mktemp -d)"
    trap 'rm -rf "$tmp"' RETURN
    printf '  Creating a new Apps Script project...\n'
    if ! ( cd "$tmp" && clasp create --type standalone --title 'AI Adaptive Training Coach' ); then
      fail 'Could not create an Apps Script project.'
      printf '  Most common cause: the Apps Script API is disabled for your account.\n' >&2
      printf '  Enable it once at https://script.google.com/home/usersettings then re-run,\n' >&2
      printf '  or create a blank project and re-run with --script-id <ID>.\n' >&2
      exit 1
    fi
    SCRIPT_ID="$(node -e "process.stdout.write(require('$tmp/.clasp.json').scriptId)" 2>/dev/null || true)"
    [[ -n "$SCRIPT_ID" ]] || { fail 'Project was created but the id could not be read.'; exit 1; }
    ok "Created project $SCRIPT_ID"
  fi

  # 5. Write .clasp.json
  step 'Writing .clasp.json (gitignored)'
  if [[ "$DRY_RUN" == "1" ]]; then
    ok "Would write scriptId=$SCRIPT_ID rootDir=src"
  else
    printf '{\n  "scriptId": "%s",\n  "rootDir": "src"\n}\n' "$SCRIPT_ID" > "$CLASP_FILE"
    ok '.clasp.json written (rootDir = src)'
  fi
  if [[ -f "$ROOT/.gitignore" ]] && ! grep -qxE '\.clasp\.json' "$ROOT/.gitignore"; then
    warn '.gitignore does not ignore .clasp.json - add it before committing.'
  fi

  # 6. Upload
  step 'Uploading src/ to Apps Script'
  if [[ "$DRY_RUN" == "1" ]]; then
    ok "Would run: npx @google/clasp@$CLASP_TAG push -f (project $SCRIPT_ID)"
  else
    clasp push -f
    ok 'Files uploaded'
  fi

  # 7. Deploy
  local url=""
  if [[ "$NO_DEPLOY" == "1" ]]; then
    step 'Skipping deployment (--no-deploy)'
  else
    step "Creating web app deployment (v$version)"
    if [[ "$DRY_RUN" == "1" ]]; then
      ok "Would run: npx @google/clasp@$CLASP_TAG version \"v$version\""
      ok "Would run: npx @google/clasp@$CLASP_TAG deploy --versionNumber <n> --description \"v$version\""
    else
      local version_out=""
      version_out="$(clasp version "v$version" 2>/dev/null || true)"
      local vnum=""
      vnum="$(printf '%s' "$version_out" | sed -nE 's/.*Created version ([0-9]+).*/\1/p' | head -1)"
      local deploy_out=""
      if [[ -n "$vnum" ]]; then
        deploy_out="$(clasp deploy --versionNumber "$vnum" --description "v$version")"
      else
        warn 'Could not create an explicit version; deploying HEAD instead.'
        deploy_out="$(clasp deploy --description "v$version")"
      fi
      ok 'Deployment created'
      step 'Looking up the web app URL'
      local id=""
      id="$(printf '%s' "$deploy_out" | grep -oE 'AKfyc[A-Za-z0-9_-]{20,}' | head -1 || true)"
      if [[ -z "$id" ]]; then
        local list=""
        list="$(clasp deployments 2>/dev/null || clasp list-deployments 2>/dev/null || true)"
        id="$(printf '%s\n' "$list" \
          | grep -E '^- [A-Za-z0-9_-]{30,} @' \
          | grep -v '@HEAD' \
          | tail -1 \
          | sed -E 's/^- ([^ ]+) @.*/\1/')"
      fi
      if [[ -n "$id" ]]; then
        url="https://script.google.com/macros/s/$id/exec"
        ok "Web app URL: $url"
      else
        warn 'Could not read the deployment URL automatically - use Deploy > Manage deployments in the editor.'
      fi
    fi
  fi

  # 8. Next steps
  printf '\nDone.\n'
  [[ -n "$url" ]] && printf '  Open your coach: %s\n' "$url"
  cat <<EOF
  Project editor:  https://script.google.com/home/projects/$SCRIPT_ID/edit
  First run inside the app:
    1. API Connections -> save Gemini key + Strava client id/secret
    2. Connect Strava (copy the localhost URL back into the app)
    3. Dashboard -> Verify Setup -> Generate 14-Day Plan -> Enable 10 PM Auto-Sync

  Re-running this script later updates the same project (push + new deployment).
EOF
  [[ "$DRY_RUN" == "1" ]] && printf 'DRY RUN complete - nothing was changed.\n'
}

main "$@"
