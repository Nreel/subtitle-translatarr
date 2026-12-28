#!/usr/bin/env bash
# Deploy subtitle-translatarr to a remote Docker host over configured SSH access.
#
# Usage:
#   cp .env.example .env   # then adjust if needed
#   bash deploy.sh --dry-run
#   bash deploy.sh
#
# The script uses the system `ssh` client and your normal SSH configuration
# (~/.ssh/config, keys, agent). Configure SSH access first; see .env.example.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

DRY_RUN=false
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=true ;;
    -h|--help)
      sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown option: $arg (use --help)" >&2
      exit 2
      ;;
  esac
done

die() {
  echo "Deploy error: $*" >&2
  exit 1
}

log() {
  echo "==> $*"
}

# ---------------------------------------------------------------------------
# .env loading and defaults
# ---------------------------------------------------------------------------

load_env() {
  local file="$1"
  [ -f "$file" ] || return 0
  local line key value
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in
      ''|'#'*) continue ;;
    esac
    case "$line" in
      *=*) ;;
      *) continue ;;
    esac
    key="${line%%=*}"
    value="${line#*=}"
    key="$(printf '%s' "$key" | tr -d '[:space:]')"
    [ -n "$key" ] || continue
    # Strip optional matching single/double quotes.
    if [[ "$value" == \"*\" && "$value" == *\" ]]; then
      value="${value:1:${#value}-2}"
    elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
      value="${value:1:${#value}-2}"
    fi
    export "$key=$value"
  done < "$file"
}

load_env "$ROOT_DIR/.env"

: "${DEPLOY_SSH_HOST:=ubuntu-server}"
: "${DEPLOY_OVERWRITE_COMPOSE:=false}"
: "${DEPLOY_REMOTE_COMPOSE:=/opt/stacks/subtitle-translator/compose.yaml}"
: "${DEPLOY_REMOTE_DATA_DIR:=/home/nreel/docker-data/subtitle-translator}"
: "${DEPLOY_ERASE_DATA:=false}"
: "${DEPLOY_PUBLIC_URL:=http://192.168.1.212:5760}"
: "${DEPLOY_AUTH_USERNAME:=admin}"
: "${DEPLOY_AUTH_PASSWORD:=admin}"
: "${DEPLOY_TZ:=Europe/Kyiv}"
: "${DEPLOY_MEDIA_SHOWS_DIR:=/mnt/seagate/Media/Shows}"
: "${DEPLOY_MEDIA_MOVIES_DIR:=/mnt/seagate/Media/Movies}"

normalize_bool() {
  local name="$1" value="$2"
  value="$(printf '%s' "$value" | tr '[:upper:]' '[:lower:]')"
  case "$value" in
    true|yes|1|on) printf 'true' ;;
    false|no|0|off) printf 'false' ;;
    *) die "$name must be true or false (got: $value)" ;;
  esac
}

DEPLOY_OVERWRITE_COMPOSE="$(normalize_bool DEPLOY_OVERWRITE_COMPOSE "$DEPLOY_OVERWRITE_COMPOSE")"
DEPLOY_ERASE_DATA="$(normalize_bool DEPLOY_ERASE_DATA "$DEPLOY_ERASE_DATA")"

# Strip trailing slashes (except root, which is rejected below).
DEPLOY_REMOTE_DATA_DIR="${DEPLOY_REMOTE_DATA_DIR%/}"
DEPLOY_REMOTE_COMPOSE="${DEPLOY_REMOTE_COMPOSE%/}"

[ -n "$DEPLOY_SSH_HOST" ] || die "DEPLOY_SSH_HOST is empty; set it in .env (see .env.example)."
[ -n "$DEPLOY_REMOTE_COMPOSE" ] || die "DEPLOY_REMOTE_COMPOSE is empty."
[ -n "$DEPLOY_REMOTE_DATA_DIR" ] || die "DEPLOY_REMOTE_DATA_DIR is empty."

case "$DEPLOY_REMOTE_COMPOSE" in
  /*) ;;
  *) die "DEPLOY_REMOTE_COMPOSE must be an absolute path on the server (got: $DEPLOY_REMOTE_COMPOSE)" ;;
esac
case "$DEPLOY_REMOTE_DATA_DIR" in
  /*) ;;
  *) die "DEPLOY_REMOTE_DATA_DIR must be an absolute path on the server (got: $DEPLOY_REMOTE_DATA_DIR)" ;;
esac

# Shell-safe single-quoted string for remote commands.
q() {
  printf "'%s'" "${1//\'/\'\\\'\'}"
}

REQUIRED_COMMANDS=(ssh tar)
for cmd in "${REQUIRED_COMMANDS[@]}"; do
  command -v "$cmd" >/dev/null 2>&1 || die "required local command not found: $cmd"
done

STACK_DIR="$(dirname "$DEPLOY_REMOTE_COMPOSE")"
COMPOSE_BASENAME="$(basename "$DEPLOY_REMOTE_COMPOSE")"
TEMPLATE_PATH="$ROOT_DIR/deploy/compose.yaml"
[ -f "$TEMPLATE_PATH" ] || die "missing compose template: $TEMPLATE_PATH"

# Guard against wiping obviously wrong directories.
case "$DEPLOY_REMOTE_DATA_DIR" in
  /|/home|/root|/opt|/opt/stacks|/usr|/var|/etc|/mnt|/media|/srv|/tmp|/boot|/bin|/lib|/lib64|/proc|/sys|/dev|"$STACK_DIR")
    die "refusing to use unsafe DEPLOY_REMOTE_DATA_DIR: $DEPLOY_REMOTE_DATA_DIR"
    ;;
esac
[ "$DEPLOY_REMOTE_DATA_DIR" != "$STACK_DIR" ] || die "DEPLOY_REMOTE_DATA_DIR must differ from the compose stack directory."
case "$DEPLOY_REMOTE_DATA_DIR" in
  */*/*) ;;
  *) die "refusing to use a top-level path as DEPLOY_REMOTE_DATA_DIR: $DEPLOY_REMOTE_DATA_DIR (use a dedicated subdirectory)" ;;
esac
case "$DEPLOY_REMOTE_DATA_DIR" in
  /home/*|/root/*)
    rest="${DEPLOY_REMOTE_DATA_DIR#/}"
    case "${rest#*/}" in
      */*) ;;
      *) die "refusing to use a user home directory as DEPLOY_REMOTE_DATA_DIR: $DEPLOY_REMOTE_DATA_DIR" ;;
    esac
    ;;
esac

sed_escape() {
  printf '%s' "$1" | sed -e 's/[\\/&|]/\\&/g'
}

render_compose() {
  local content
  content="$(cat "$TEMPLATE_PATH")"
  local pair placeholder value escaped
  for pair in \
    "__PUBLIC_URL__|$DEPLOY_PUBLIC_URL" \
    "__AUTH_USERNAME__|$DEPLOY_AUTH_USERNAME" \
    "__AUTH_PASSWORD__|$DEPLOY_AUTH_PASSWORD" \
    "__TZ__|$DEPLOY_TZ" \
    "__REMOTE_DATA_DIR__|$DEPLOY_REMOTE_DATA_DIR" \
    "__MEDIA_SHOWS_DIR__|$DEPLOY_MEDIA_SHOWS_DIR" \
    "__MEDIA_MOVIES_DIR__|$DEPLOY_MEDIA_MOVIES_DIR"; do
    placeholder="${pair%%|*}"
    value="${pair#*|}"
    escaped="$(sed_escape "$value")"
    content="$(printf '%s\n' "$content" | sed -e "s|$placeholder|$escaped|g")"
  done
  printf '%s\n' "$content"
}

run_remote() {
  local command="$1"
  if [ "$DRY_RUN" = true ]; then
    echo "    [dry-run] ssh $DEPLOY_SSH_HOST $command"
    return 0
  fi
  ssh "$DEPLOY_SSH_HOST" "$command"
}

log "Deploy target: $DEPLOY_SSH_HOST"
log "Remote compose: $DEPLOY_REMOTE_COMPOSE"
log "Remote data:    $DEPLOY_REMOTE_DATA_DIR"
log "Compose file:   overwrite=$DEPLOY_OVERWRITE_COMPOSE"
log "Erase data:     $DEPLOY_ERASE_DATA"

# ---------------------------------------------------------------------------
# 1. Check SSH access
# ---------------------------------------------------------------------------

log "Checking SSH access..."
if [ "$DRY_RUN" = true ]; then
  echo "    [dry-run] ssh $DEPLOY_SSH_HOST true"
else
  if ! ssh -o ConnectTimeout=10 "$DEPLOY_SSH_HOST" true; then
    die "cannot connect with 'ssh $DEPLOY_SSH_HOST'. Configure ~/.ssh/config and key authentication (see .env.example) and verify with: ssh $DEPLOY_SSH_HOST true"
  fi
fi

# ---------------------------------------------------------------------------
# 2. Prepare remote directories / optional data erase
# ---------------------------------------------------------------------------

log "Preparing remote directories..."
if [ "$DEPLOY_ERASE_DATA" = true ]; then
  echo "WARNING: DEPLOY_ERASE_DATA=true — deleting remote data directory $DEPLOY_REMOTE_DATA_DIR (settings, state and queue)."
  run_remote "rm -rf -- $(q "$DEPLOY_REMOTE_DATA_DIR") && mkdir -p -- $(q "$DEPLOY_REMOTE_DATA_DIR")"
else
  run_remote "mkdir -p -- $(q "$STACK_DIR") $(q "$DEPLOY_REMOTE_DATA_DIR")"
fi

# ---------------------------------------------------------------------------
# 3. Sync build context (package.json, Dockerfile, .dockerignore, src/)
# ---------------------------------------------------------------------------

log "Syncing application source to $STACK_DIR..."
if [ "$DRY_RUN" = true ]; then
  echo "    [dry-run] tar -czf - package.json Dockerfile .dockerignore src | ssh $DEPLOY_SSH_HOST 'tar -xzf - -C $(q "$STACK_DIR")'"
else
  tar -czf - package.json Dockerfile .dockerignore src \
    | ssh "$DEPLOY_SSH_HOST" "mkdir -p -- $(q "$STACK_DIR") && tar -xzf - -C $(q "$STACK_DIR")"
fi

# ---------------------------------------------------------------------------
# 4. Compose file: overwrite when configured, otherwise install only if missing
# ---------------------------------------------------------------------------

REMOTE_HAS_COMPOSE=false
if [ "$DRY_RUN" = false ]; then
  if ssh "$DEPLOY_SSH_HOST" "test -f $(q "$DEPLOY_REMOTE_COMPOSE")"; then
    REMOTE_HAS_COMPOSE=true
  fi
fi

if [ "$DEPLOY_OVERWRITE_COMPOSE" = true ]; then
  log "Writing rendered compose to $DEPLOY_REMOTE_COMPOSE (overwrite enabled; previous file backed up if present)..."
  RENDERED_COMPOSE="$(render_compose)"
  if [ "$DRY_RUN" = true ]; then
    echo "    [dry-run] backup existing compose (if any) and write rendered template to $DEPLOY_REMOTE_COMPOSE"
  else
    if [ "$REMOTE_HAS_COMPOSE" = true ]; then
      run_remote "cp -f -- $(q "$DEPLOY_REMOTE_COMPOSE") $(q "$DEPLOY_REMOTE_COMPOSE.bak")"
    fi
    printf '%s' "$RENDERED_COMPOSE" | ssh "$DEPLOY_SSH_HOST" "cat > $(q "$DEPLOY_REMOTE_COMPOSE")"
  fi
elif [ "$DRY_RUN" = true ]; then
  echo "    [dry-run] would keep an existing remote compose file (DEPLOY_OVERWRITE_COMPOSE=false), or write the rendered template if missing"
elif [ "$REMOTE_HAS_COMPOSE" = true ]; then
  log "Keeping existing remote compose (DEPLOY_OVERWRITE_COMPOSE=false)."
else
  log "Remote compose not found; installing rendered template at $DEPLOY_REMOTE_COMPOSE..."
  RENDERED_COMPOSE="$(render_compose)"
  printf '%s' "$RENDERED_COMPOSE" | ssh "$DEPLOY_SSH_HOST" "cat > $(q "$DEPLOY_REMOTE_COMPOSE")"
fi

# ---------------------------------------------------------------------------
# 5. Build and start the stack
# ---------------------------------------------------------------------------

log "Building and starting stack with docker compose..."
run_remote "cd $(q "$STACK_DIR") && docker compose -f $(q "$DEPLOY_REMOTE_COMPOSE") up -d --build"
run_remote "cd $(q "$STACK_DIR") && docker compose -f $(q "$DEPLOY_REMOTE_COMPOSE") ps"

# ---------------------------------------------------------------------------
# 6. Health check via the public URL (when curl is available)
# ---------------------------------------------------------------------------

if [ "$DRY_RUN" = false ] && [ -n "$DEPLOY_PUBLIC_URL" ] && command -v curl >/dev/null 2>&1; then
  log "Waiting for $DEPLOY_PUBLIC_URL/api/health ..."
  health_ok=false
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 3 "$DEPLOY_PUBLIC_URL/api/health" >/dev/null 2>&1; then
      health_ok=true
      break
    fi
    sleep 1
  done
  if [ "$health_ok" = true ]; then
    echo "==> Health OK: $(curl -fsS --max-time 5 "$DEPLOY_PUBLIC_URL/api/health")"
  else
    echo "WARNING: health endpoint did not respond at $DEPLOY_PUBLIC_URL/api/health (container may still be starting)." >&2
  fi
fi

log "Deploy complete."
