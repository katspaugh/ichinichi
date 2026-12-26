#!/bin/sh
# Starts or deletes a throwaway Supabase for the tests of this package.
#   local-supabase.sh start   prints the environment variables the tests need
#   local-supabase.sh stop    deletes it, data included
# It is never linked to a real project, and reads no .env file.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
cli=${SUPABASE_CLI:-"$root/node_modules/.bin/supabase"}
work=${TMPDIR:-/tmp}/ichinichi-packages-test

prepare() {
  rm -rf "$work"
  mkdir -p "$work/supabase/migrations"
  cp "$here/local-supabase.toml" "$work/supabase/config.toml"
  # Two old migrations share a version number, which the CLI refuses, and it skips
  # any file called "init". Number the copies instead, keeping their order.
  number=10000000000000
  for file in "$root"/supabase/migrations/*.sql; do
    number=$((number + 1))
    cp "$file" "$work/supabase/migrations/${number}_from_$(basename "$file")"
  done
}

case "${1:-}" in
start)
  prepare
  "$cli" --workdir "$work" start >&2 \
    -x studio,postgres-meta,imgproxy,mailpit,edge-runtime,logflare,vector,supavisor
  settings=$("$cli" --workdir "$work" status -o env \
    --override-name api.url=TEST_SUPABASE_URL \
    --override-name auth.anon_key=TEST_SUPABASE_ANON_KEY \
    --override-name db.url=TEST_SUPABASE_DB_URL | grep '^TEST_SUPABASE_' | tr -d '"')
  # Without them the tests would be skipped, which looks like success.
  for name in URL ANON_KEY DB_URL; do
    case "$settings" in
    *"TEST_SUPABASE_$name="?*) ;;
    *)
      echo "The CLI did not report TEST_SUPABASE_$name" >&2
      exit 1
      ;;
    esac
  done
  echo "$settings"
  ;;
stop)
  "$cli" --workdir "$work" stop --no-backup >&2
  rm -rf "$work"
  ;;
*)
  echo "usage: $0 start|stop" >&2
  exit 2
  ;;
esac
