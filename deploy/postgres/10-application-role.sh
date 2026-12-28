#!/bin/sh
# Runs once, when the data directory is created. The server owns its database but is no superuser,
# so it cannot switch off constraints or triggers for the whole cluster.
set -eu

psql --set=ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    --set=role="$NEXUS_DB_USER" --set=password="$NEXUS_DB_PASSWORD" --set=database="$NEXUS_DB_NAME" <<'SQL'
create role :"role" login nosuperuser nocreatedb nocreaterole password :'password';
create database :"database" owner :"role";
revoke connect on database :"database" from public;
SQL
