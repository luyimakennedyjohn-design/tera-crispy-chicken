#!/usr/bin/env bash
# Browser tests: drives /book/ and /host/ against the real schema through a tiny
# local stand-in for Supabase's REST + Auth endpoints (server.mjs).
# Usage: booking/tests/e2e/run.sh   (needs Postgres, Node 18+, Playwright; run `npm install` in booking/ first)
set -euo pipefail
source "$(dirname "$0")/../lib.sh"
start_db
"${psql[@]}" -c "insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'host@tera.test');
                 insert into restaurant_staff select id, '00000000-0000-0000-0000-0000000000aa', 'owner' from restaurants;"
port=$((30000 + RANDOM % 10000))
node "$here/e2e/server.mjs" "$port" & server_pid=$!
for _ in $(seq 50); do curl -sf "http://127.0.0.1:$port/book/" >/dev/null && break; sleep 0.1; done
BASE="http://127.0.0.1:$port" node "$here/e2e/e2e.mjs"
