#!/usr/bin/env bash
set -Eeuo pipefail

# Tiwlo VPS One-Command Production Deployment & Setup
# Auto-installs system packages (ffmpeg, curl, git), backend dependencies,
# configures permissions, reloads PM2, and verifies health.

if [[ "${EUID}" -ne 0 ]]; then
  echo "Error: This script must be run as root or with sudo."
  echo "Usage: sudo ./deploy-production.sh"
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MODE="${1:-native}"

ensure_rust_toolchain() {
  if command -v cargo >/dev/null 2>&1; then
    echo "Rust toolchain already installed: $(cargo --version)"
    return
  fi
  echo "Rust toolchain is missing; installing rustup non-interactively..."
  if ! command -v curl >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y
    apt-get install -y curl
  fi
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  export PATH="$HOME/.cargo/bin:$PATH"
  command -v cargo >/dev/null 2>&1 || {
    echo "Error: Rust installation completed but cargo is unavailable."
    exit 1
  }
}

build_rust_backend() {
  ensure_rust_toolchain
  if [[ ! -f "$ROOT_DIR/server/rust-backend/Cargo.lock" ||
        "$ROOT_DIR/server/rust-backend/Cargo.toml" -nt "$ROOT_DIR/server/rust-backend/Cargo.lock" ]]; then
    echo "Rust dependency manifest changed; resolving Cargo.lock..."
    cargo generate-lockfile --manifest-path "$ROOT_DIR/server/rust-backend/Cargo.toml"
  fi
  echo "--- Building Rust backend ---"
  cargo build --locked --release --manifest-path "$ROOT_DIR/server/rust-backend/Cargo.toml"
}

configure_native_rust_service() {
  local service_file="/etc/systemd/system/tiwlo-rust.service"
  cat > "$service_file" <<EOF
[Unit]
Description=Tiwlo Rust backend
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$ROOT_DIR/server/rust-backend
EnvironmentFile=-$ROOT_DIR/.env
Environment=TIWLO_RUST_BIND=127.0.0.1:7100
ExecStart=$ROOT_DIR/server/rust-backend/target/release/tiwlo-rust-backend
Restart=always
RestartSec=5
User=root

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable --now tiwlo-rust
}

ensure_node_dependencies() {
  local directory="$1"
  local install_args="${2:-}"
  if [[ -d "$directory/node_modules" ]]; then
    echo "Node dependencies already installed in $directory; skipping install."
    return
  fi
  echo "Installing Node dependencies in $directory..."
  # shellcheck disable=SC2086
  npm --prefix "$directory" install $install_args --no-audit --no-fund --silent
}

ensure_native_rust_environment() {
  touch "$ROOT_DIR/.env"
  chmod 600 "$ROOT_DIR/.env"
  if ! grep -q '^TIWLO_INTERNAL_IDENTITY_SECRET=' "$ROOT_DIR/.env"; then
    printf 'TIWLO_INTERNAL_IDENTITY_SECRET=%s\n' "$(openssl rand -hex 32)" >> "$ROOT_DIR/.env"
  fi
  if ! grep -q '^TIWLO_RUST_BACKEND_URL=' "$ROOT_DIR/.env"; then
    printf 'TIWLO_RUST_BACKEND_URL=http://127.0.0.1:7100\n' >> "$ROOT_DIR/.env"
  fi
}

prune_docker_caches() {
  if ! command -v docker >/dev/null 2>&1; then
    return
  fi
  echo "--- Purging ALL old unused Docker images, dangling layers, build cache & exited containers (preserving volumes, PostgreSQL, /srv/tiwlo-tenants, and /srv/tiwlo-backups) ---"
  # Never pass --volumes or touch active PostgreSQL, /srv/tiwlo-tenants, or /srv/tiwlo-backups
  docker container prune -f --filter "label!=tiwlo.managed=vps" || true
  docker image prune -af --filter "label!=tiwlo.role=vps-runtime" || true
  docker builder prune -af || true
  docker network prune -f --filter "label!=tiwlo.role=vps-network" || true
}

clean_client_build_temp() {
  if [[ -d "$ROOT_DIR/client" ]]; then
    echo "--- Clearing stale client build temp folders ---"
    rm -rf "$ROOT_DIR/client/dist" "$ROOT_DIR/client/.vite" "$ROOT_DIR/.vite" || true
  fi
  if [[ -d "$ROOT_DIR/.git" ]]; then
  git -C "$ROOT_DIR" clean -fd -e .env -e docker/.env.production -e server_config.local.json -e upload/ -e server/data/email/ || true
  fi
}

# Load the shared, non-secret platform settings. Systemd/PM2 environment values
# take precedence over this file.
if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  . "$ROOT_DIR/.env"
  set +a
fi

# If explicitly running Docker mode
if [[ "$MODE" == "--docker" || "$MODE" == "docker" ]]; then
  echo "=== Running Docker Deployment Mode ==="
  ENV_FILE="$ROOT_DIR/docker/.env.production"
  touch "$ROOT_DIR/.env"
  chmod 600 "$ROOT_DIR/.env"

  if ! grep -q '^TIWLO_INBOUND_TOKEN=.' "$ROOT_DIR/.env"; then
    sed -i '/^TIWLO_INBOUND_TOKEN=/d' "$ROOT_DIR/.env"
    printf 'TIWLO_INBOUND_TOKEN=%s\n' "$(openssl rand -hex 32)" >> "$ROOT_DIR/.env"
  fi

  if ! command -v docker >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update -y
    apt-get install -y docker.io docker-compose-plugin openssl
    systemctl enable --now docker
  fi

  if [[ ! -f "$ENV_FILE" ]]; then
    DB_PASSWORD="$(openssl rand -hex 32)"
    REDIS_PASSWORD="$(openssl rand -hex 32)"
    IDENTITY_SECRET="$(openssl rand -hex 32)"
    umask 077
    cat > "$ENV_FILE" <<EOF
POSTGRES_USER=tiwlo
POSTGRES_DB=tiwlo_master
POSTGRES_PASSWORD=$DB_PASSWORD
REDIS_PASSWORD=$REDIS_PASSWORD
TIWLO_INTERNAL_IDENTITY_SECRET=$IDENTITY_SECRET
EOF
  fi
  chmod 600 "$ENV_FILE"

  if ! grep -q '^REDIS_PASSWORD=' "$ENV_FILE"; then
    printf '\nREDIS_PASSWORD=%s\n' "$(openssl rand -hex 32)" >> "$ENV_FILE"
  fi
  if ! grep -q '^TIWLO_INTERNAL_IDENTITY_SECRET=' "$ENV_FILE"; then
    printf 'TIWLO_INTERNAL_IDENTITY_SECRET=%s\n' "$(openssl rand -hex 32)" >> "$ENV_FILE"
  fi
  if ! grep -q '^TURN_SHARED_SECRET=.' "$ENV_FILE"; then
    sed -i '/^TURN_SHARED_SECRET=/d' "$ENV_FILE"
    printf 'TURN_SHARED_SECRET=%s\n' "$(openssl rand -hex 32)" >> "$ENV_FILE"
  fi
  TURN_BIND_IP=""
  TURN_EXTERNAL_IP=""
  if [[ -n "${VITE_SERVER_IPV6:-}" ]] && ip -6 -o addr show scope global 2>/dev/null | grep -Fq " ${VITE_SERVER_IPV6}/"; then
    TURN_BIND_IP="$VITE_SERVER_IPV6"
    TURN_EXTERNAL_IP="$VITE_SERVER_IPV6"
  elif [[ -n "${VITE_SERVER_IPV4:-}" ]] && ip -4 -o addr show scope global 2>/dev/null | grep -Fq " ${VITE_SERVER_IPV4}/"; then
    TURN_BIND_IP="$VITE_SERVER_IPV4"
    TURN_EXTERNAL_IP="$VITE_SERVER_IPV4"
  else
    TURN_BIND_IP="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.*src \([0-9.]*\).*/\1/p' | head -n1 || true)"
    TURN_EXTERNAL_IP="${VITE_SERVER_IPV4:-}"
  fi
  if [[ -z "$TURN_BIND_IP" || -z "$TURN_EXTERNAL_IP" ]]; then
    echo "Error: Could not resolve TURN bind/public addresses. Set VITE_SERVER_IPV4 or a locally assigned VITE_SERVER_IPV6." >&2
    exit 1
  fi
  sed -i '/^TURN_BIND_IP=/d;/^TURN_EXTERNAL_IP=/d;/^TURN_HOSTNAME=/d' "$ENV_FILE"
  printf 'TURN_BIND_IP=%s\nTURN_EXTERNAL_IP=%s\nTURN_HOSTNAME=turn.%s\n' "$TURN_BIND_IP" "$TURN_EXTERNAL_IP" "${VITE_PRIMARY_DOMAIN:-tiwlo.com}" >> "$ENV_FILE"
  clean_client_build_temp
  cd "$ROOT_DIR"
  local_dns_v4="127.0.0.1"
  if [[ -n "${VITE_SERVER_IPV4:-}" ]] && ip -4 addr show 2>/dev/null | grep -Fq " ${VITE_SERVER_IPV4}/"; then
    local_dns_v4="${VITE_SERVER_IPV4}"
  else
    detected_lan_v4="$(ip -4 route get 1.1.1.1 2>/dev/null | sed -n 's/.*src \([0-9.]*\).*/\1/p' | head -n1 || true)"
    if [[ -n "${detected_lan_v4}" ]]; then
      local_dns_v4="${detected_lan_v4}"
    fi
  fi
  local_dns_v6="::1"
  if [[ -n "${VITE_SERVER_IPV6:-}" ]] && ip -6 addr show 2>/dev/null | grep -Fq " ${VITE_SERVER_IPV6}/"; then
    local_dns_v6="${VITE_SERVER_IPV6}"
  fi
  sed -i '/^DNS_BIND_IPV4=/d;/^DNS_BIND_IPV6=/d' "$ROOT_DIR/.env"
  printf 'DNS_BIND_IPV4=%s\nDNS_BIND_IPV6=%s\n' "$local_dns_v4" "$local_dns_v6" >> "$ROOT_DIR/.env"
  if [[ -f "$ROOT_DIR/server/ubuntu/host-daemon/install-host-daemon.sh" ]]; then
    echo "--- Installing/updating Tiwlo VPS host daemon, SSH mux, and Ubuntu VPS runtime ---"
    bash "$ROOT_DIR/server/ubuntu/host-daemon/install-host-daemon.sh"
  fi
  docker compose --env-file .env --env-file docker/.env.production -f docker/docker-compose.production.yml build --pull --no-cache app dns
  docker compose --env-file .env --env-file docker/.env.production -f docker/docker-compose.production.yml up -d --build --force-recreate --remove-orphans --wait --wait-timeout 1200
  prune_docker_caches

  echo "--- Provisioning host Postfix for Docker mail ---"
  ensure_node_dependencies "$ROOT_DIR/server" "--omit=dev"
  POSTGRES_USER="$(sed -n 's/^POSTGRES_USER=//p' "$ENV_FILE" | head -n 1)"
  POSTGRES_DB="$(sed -n 's/^POSTGRES_DB=//p' "$ENV_FILE" | head -n 1)"
  POSTGRES_PASSWORD="$(sed -n 's/^POSTGRES_PASSWORD=//p' "$ENV_FILE" | head -n 1)"
  POSTGRES_USER="${POSTGRES_USER:-tiwlo}"
  POSTGRES_DB="${POSTGRES_DB:-tiwlo_master}"
  if [[ -z "$POSTGRES_PASSWORD" ]]; then
    echo "Error: POSTGRES_PASSWORD is missing from $ENV_FILE." >&2
    exit 1
  fi
  export DATABASE_URL="postgres://${POSTGRES_USER}:${POSTGRES_PASSWORD}@127.0.0.1:5432/${POSTGRES_DB}"
  export TIWLO_DOCKER_SUBNET="172.30.240.0/24"
  node "$ROOT_DIR/server/scripts/provision-mail.js"
  unset DATABASE_URL TIWLO_DOCKER_SUBNET POSTGRES_USER POSTGRES_DB POSTGRES_PASSWORD

  if [[ -d "$ROOT_DIR/server/data/email" ]]; then
    docker compose --env-file .env --env-file docker/.env.production -f docker/docker-compose.production.yml exec -T app sh -c 'mkdir -p /app/server/data/email && chmod 750 /app/server/data/email'
    for email_file in "$ROOT_DIR/server/data/email/"*; do
      [[ -f "$email_file" ]] || continue
      email_name="$(basename "$email_file")"
      docker compose --env-file .env --env-file docker/.env.production -f docker/docker-compose.production.yml exec -T app sh -c "cat > \"/app/server/data/email/${email_name}\" && chmod 640 \"/app/server/data/email/${email_name}\"" < "$email_file"
    done
    docker compose --env-file .env --env-file docker/.env.production -f docker/docker-compose.production.yml exec -T app node -e 'import("./server/db/postgres.js").then(async ({ getPgPool }) => { const { ensurePlatformDnsSchema } = await import("./server/dns/platformDnsRecords.js"); await ensurePlatformDnsSchema(getPgPool()); process.exit(0); }).catch((err) => { console.error(err); process.exit(1); });'
  fi

  docker compose --env-file .env --env-file docker/.env.production -f docker/docker-compose.production.yml ps
  exit 0
fi

if [[ "$MODE" == "--rust-only" || "$MODE" == "rust-only" ]]; then
  ensure_native_rust_environment
  build_rust_backend
  configure_native_rust_service
  curl --fail --silent --show-error http://127.0.0.1:7100/health
  echo
  echo "Rust backend deployment completed."
  exit 0
fi

# ========================================================
# Native VPS Deployment Mode (PM2 + Nginx + PostgreSQL)
# ========================================================
echo "=========================================================="
echo "    TIWLO PRODUCTION SERVER DEPLOYMENT & SETUP ENGINE     "
echo "=========================================================="
echo "Working directory: $ROOT_DIR"

# 1. System Dependencies (ffmpeg, curl, git, openssl)
echo "--- Step 1: Ensuring System Packages (FFmpeg, OpenSSL, Curl) ---"
MISSING_PKGS=""
if ! command -v ffmpeg >/dev/null 2>&1; then
  MISSING_PKGS="$MISSING_PKGS ffmpeg"
fi
if ! command -v curl >/dev/null 2>&1; then
  MISSING_PKGS="$MISSING_PKGS curl"
fi
if ! command -v git >/dev/null 2>&1; then
  MISSING_PKGS="$MISSING_PKGS git"
fi
if ! command -v openssl >/dev/null 2>&1; then
  MISSING_PKGS="$MISSING_PKGS openssl"
fi
if ! command -v psql >/dev/null 2>&1; then
  MISSING_PKGS="$MISSING_PKGS postgresql postgresql-contrib"
fi
if ! command -v python3 >/dev/null 2>&1; then
  MISSING_PKGS="$MISSING_PKGS python3 python3-venv python3-pip"
elif ! python3 -m venv --help >/dev/null 2>&1; then
  MISSING_PKGS="$MISSING_PKGS python3-venv"
fi
if ! dpkg-query -W -f='${Status}' python3-venv 2>/dev/null | grep -q 'install ok installed'; then
  MISSING_PKGS="$MISSING_PKGS python3-venv"
fi

if [[ -n "$MISSING_PKGS" ]]; then
  echo "Installing missing system packages:$MISSING_PKGS..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y
  apt-get install -y $MISSING_PKGS
else
  echo "All required system utilities (including FFmpeg & PostgreSQL) are installed."
fi

# Ensure PostgreSQL service is active and tiwlo_master database exists
if command -v psql >/dev/null 2>&1; then
  systemctl enable --now postgresql 2>/dev/null || true
  sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname = 'tiwlo_master'" | grep -q 1 || sudo -u postgres psql -c "CREATE DATABASE tiwlo_master;" 2>/dev/null || true
  sudo -u postgres psql -c "GRANT ALL PRIVILEGES ON DATABASE tiwlo_master TO postgres;" 2>/dev/null || true
fi

# 2. Prepare Storage & Directory Structure
echo "--- Step 2: Preparing Storage & Permissions ---"
mkdir -p "$ROOT_DIR/server/data/db/stores"
mkdir -p "$ROOT_DIR/server/uploads"
mkdir -p "$ROOT_DIR/upload"
chmod -R u+rwX "$ROOT_DIR/upload" "$ROOT_DIR/server/uploads" "$ROOT_DIR/server/data" 2>/dev/null || true

# 2b. Build Frontend Client
echo "--- Step 2b: Building Production Frontend Client ---"
if [[ -d "$ROOT_DIR/client" ]]; then
  clean_client_build_temp
  ensure_node_dependencies "$ROOT_DIR/client"
  cd "$ROOT_DIR/client"
  npm run build
  cd "$ROOT_DIR"
fi

if [[ -d "$ROOT_DIR/client/dist" ]]; then
  find "$ROOT_DIR/client/dist" -type d -exec chmod 755 {} +
  find "$ROOT_DIR/client/dist" -type f -exec chmod 644 {} +
fi

# Build the PICK React landing page and admin dashboard as a static subdomain app.
if [[ -d "$ROOT_DIR/pick/landing-page" ]]; then
  PICK_WEB_DIR="$ROOT_DIR/pick/landing-page"
  if [[ ! -d "$PICK_WEB_DIR/node_modules/next" ]]; then
    if command -v pnpm >/dev/null 2>&1; then
      (cd "$PICK_WEB_DIR" && pnpm install --frozen-lockfile)
    elif command -v corepack >/dev/null 2>&1; then
      (cd "$PICK_WEB_DIR" && corepack pnpm install --frozen-lockfile)
    else
      echo "Error: pnpm or Corepack is required to build the PICK dashboard."
      exit 1
    fi
  fi
  if command -v pnpm >/dev/null 2>&1; then
    (cd "$PICK_WEB_DIR" && pnpm run build)
  else
    (cd "$PICK_WEB_DIR" && corepack pnpm run build)
  fi
  find "$PICK_WEB_DIR/out" -type d -exec chmod 755 {} +
  find "$PICK_WEB_DIR/out" -type f -exec chmod 644 {} +
fi

# 3. Backend Dependencies
echo "--- Step 3: Installing Backend Production Dependencies ---"
if [[ -d "$ROOT_DIR/server" ]]; then
  ensure_node_dependencies "$ROOT_DIR/server" "--omit=dev"
  echo "Backend dependencies installed successfully."
fi

# 3b. Rust backend
echo "--- Step 3b: Ensuring Rust backend ---"
ensure_native_rust_environment
build_rust_backend
configure_native_rust_service

# 4. Process Reload (PM2)
echo "--- Step 4: Reloading PM2 Services ---"
if ! command -v pm2 >/dev/null 2>&1; then
  echo "PM2 is missing; installing it globally..."
  npm install --global pm2 --no-audit --no-fund --silent
fi
if command -v pm2 >/dev/null 2>&1; then
  ensure_node_dependencies "$ROOT_DIR"
  if [[ -f "$ROOT_DIR/ecosystem.config.cjs" ]]; then
    pm2 startOrReload "$ROOT_DIR/ecosystem.config.cjs" --update-env
  else
    pm2 delete tiwlo-backend 2>/dev/null || true
    pm2 start "$ROOT_DIR/server/server.js" --name tiwlo-backend --cwd "$ROOT_DIR/server" --update-env
  fi
  if [[ -f "$ROOT_DIR/server/dns/dnsServer.js" ]]; then
    pm2 reload tiwlo-dns || pm2 restart tiwlo-dns || pm2 start "$ROOT_DIR/server/dns/dnsServer.js" --name tiwlo-dns || true
  fi
  sleep 2
  echo "--- Step 4b: Provisioning Native Tiwlo Mail Transport ---"
  node "$ROOT_DIR/server/scripts/provision-mail.js"
  pm2 save
  pm2 startup systemd -u root --hp /root 2>/dev/null || true
  echo "PM2 services active."
else
  echo "Warning: PM2 not found in PATH."
fi

if [[ -d "$ROOT_DIR/pick/landing-page" ]] && [[ "$MODE" != "--docker" && "$MODE" != "docker" ]]; then
  echo "--- Provisioning pick.tiwlo.com DNS-backed HTTPS ---"
  cd "$ROOT_DIR"
  node --input-type=module -e "import('./server/dns/sslManager.js').then(({ provisionPickDashboardSsl }) => provisionPickDashboardSsl()).catch((error) => { console.error(error); process.exit(1); })"
fi

# 4b. Configure Nginx Media Reverse Proxy for /upload and /uploads
echo "--- Step 4b: Verifying Nginx Media Reverse Proxy ---"
if command -v nginx >/dev/null 2>&1; then
  for CONF in /etc/nginx/sites-available/tiwlo /etc/nginx/sites-available/default /etc/nginx/conf.d/tiwlo.conf; do
    if [[ -f "$CONF" ]] && grep -q "location /api/" "$CONF" && ! grep -q "location /upload/" "$CONF"; then
      echo "Configuring Nginx /upload/ and /uploads/ proxy in $CONF..."
      sed -i '/location \/api\/ {/i \
    location /upload/ {\
        proxy_pass http://127.0.0.1:5001/upload/;\
        proxy_http_version 1.1;\
        proxy_set_header Upgrade $http_upgrade;\
        proxy_set_header Connection "upgrade";\
        proxy_set_header Host $host;\
        proxy_cache_bypass $http_upgrade;\
        client_max_body_size 100M;\
    }\
    location /uploads/ {\
        proxy_pass http://127.0.0.1:5001/uploads/;\
        proxy_http_version 1.1;\
        proxy_set_header Upgrade $http_upgrade;\
        proxy_set_header Connection "upgrade";\
        proxy_set_header Host $host;\
        proxy_cache_bypass $http_upgrade;\
        client_max_body_size 100M;\
    }' "$CONF"
      nginx -t 2>/dev/null && systemctl reload nginx 2>/dev/null || true
    fi
  done
fi

# 5. Verification
echo "--- Step 5: Validating Health Status ---"
sleep 2
if curl --fail --silent --show-error http://127.0.0.1:5001/api/health >/dev/null 2>&1 || curl --fail --silent --show-error http://127.0.0.1:5000/api/health >/dev/null 2>&1; then
  echo "Health check succeeded!"
else
  echo "Waiting for service initialization (3s)..."
  sleep 3
  curl --fail --silent --show-error http://127.0.0.1:5001/api/health || true
fi

VERIFY_ROUTE_RESPONSE="$(curl --silent --show-error --output /dev/null --write-out '%{http_code} %{content_type}' --request POST http://127.0.0.1:5001/api/verification/liveness/session || true)"
if [[ "$VERIFY_ROUTE_RESPONSE" != 401\ application/json* ]]; then
  echo "Verification API route check failed ($VERIFY_ROUTE_RESPONSE; expected JSON HTTP 401 from the mounted authenticated route)."
  exit 1
fi
echo "Verification API route is mounted and responding from the deployed backend."

prune_docker_caches

echo "=========================================================="
echo "   DEPLOYMENT COMPLETED SUCCESSFULLY ON TIWLO LIVE SERVER!"
echo "   Domain: https://${VITE_PRIMARY_DOMAIN:-tiwlo.com}"
echo "=========================================================="
