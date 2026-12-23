#!/usr/bin/env bash
# Keeps the Insights reader role's grants when Insights itself signs in as that role
# (INSIGHTS_PG_URL=postgres://insights_reader@host:port) instead of as a superuser. Run it as a
# superuser, on a timer and after an app adds tables, with the usual libpq variables
# (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGSSLMODE, ...):
#
#   INSIGHTS_SOURCES="books crm" ./grant-reader.sh
#
# It gives the role the same access lib/sources.ts grantReader does (every column except those
# matching SECRET_COLUMN, nothing else), one transaction per database. It never sets the role's
# password: create the role once with the password Insights derives from INSIGHTS_SECRET.
set -euo pipefail

role=${INSIGHTS_READER_ROLE:-insights_reader}
sources=${INSIGHTS_SOURCES:-}
[ -n "$sources" ] || sources="books crm desk base planner forms trust"

# Same pattern as SECRET_COLUMN in lib/sources.ts, matched against the lower-cased name.
secret='(pass(word|wd)?|secret|token|api_?key|private_?key|hash|salt|encrypt|_enc$|^pin$|_pin$|pin_|pin$|(^|_)otp(_|$)|mfa|totp|credential|ssn|tax_?id|account_?number|routing_?number|iban|cvv|card_?number)'

columns_sql="SELECT c.table_schema, c.table_name, c.column_name
  FROM information_schema.columns c
  JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
 WHERE c.table_schema NOT IN ('pg_catalog', 'information_schema') AND c.table_schema NOT LIKE 'pg_%'
   AND t.table_type IN ('BASE TABLE', 'VIEW')
 ORDER BY c.table_schema, c.table_name, c.ordinal_position"

[ "$(psql -X -At -d postgres -c "SELECT count(*) FROM pg_roles WHERE rolname = '${role//\'/\'\'}'")" = 1 ] \
  || { echo "grant-reader: role $role does not exist" >&2; exit 1; }

status=0
for db in $sources; do
  [[ $db =~ ^[a-z][a-z0-9_]*$ ]] || { echo "grant-reader: skipping bad name $db" >&2; continue; }
  if [ "$(psql -X -At -d postgres -c "SELECT count(*) FROM pg_database WHERE datname = '$db'")" != 1 ]; then
    echo "grant-reader: $db missing"
    continue
  fi
  sql=$(psql -X -At -F $'\t' -d "$db" -c "$columns_sql" | awk -F'\t' -v role="$role" -v db="$db" -v secret="$secret" '
    function q(s) { gsub(/"/, "\"\"", s); return "\"" s "\"" }
    function flush() {
      if (key == "") return
      printf "REVOKE ALL ON %s FROM %s;\n", tbl, q(role)
      if (nsecret == 0) printf "GRANT SELECT ON %s TO %s;\n", tbl, q(role)
      else if (safe != "") printf "GRANT SELECT (%s) ON %s TO %s;\n", safe, tbl, q(role)
      tables++
    }
    BEGIN { print "BEGIN;"; printf "GRANT CONNECT ON DATABASE %s TO %s;\n", q(db), q(role) }
    {
      if ($1 SUBSEP $2 != key) {
        flush()
        key = $1 SUBSEP $2; tbl = q($1) "." q($2); safe = ""; nsecret = 0
        if (!($1 in schemas)) { schemas[$1] = 1; printf "GRANT USAGE ON SCHEMA %s TO %s;\n", q($1), q(role) }
      }
      if (tolower($3) ~ secret) { nsecret++; hidden++ }
      else safe = safe (safe == "" ? "" : ", ") q($3)
    }
    END { flush(); print "COMMIT;"; printf "-- %d tables, %d hidden columns\n", tables, hidden }')
  summary=$(tail -n1 <<<"$sql")
  if psql -X -q -v ON_ERROR_STOP=1 -d "$db" <<<"$sql" >/dev/null; then
    echo "grant-reader: $db ok ${summary#-- }"
  else
    echo "grant-reader: $db FAILED" >&2
    status=1
  fi
done
exit $status
