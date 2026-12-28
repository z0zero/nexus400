#!/bin/sh
# Creates the roles and the database. The image of PostgreSQL runs it once, when the data directory is created. An administrator
# may run it again at any time: it adds what is missing and sets both passwords.
#
#   owner          applies the migrations and owns every object
#   nexus_engine   nobody signs in with it, the migrations grant it what the engine needs
#   login          the running server, a member of nexus_engine
#
# None of them is a superuser, so nobody can switch off constraints or triggers for the whole cluster.
set -eu

if [ "$NEXUS_DB_OWNER" = "$NEXUS_DB_USER" ]; then
    echo "NEXUS_DB_OWNER and NEXUS_DB_USER must be two roles" >&2
    exit 1
fi

psql --set=ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres <<'SQL'
\getenv database NEXUS_DB_NAME
\getenv owner NEXUS_DB_OWNER
\getenv owner_password NEXUS_DB_OWNER_PASSWORD
\getenv login NEXUS_DB_USER
\getenv login_password NEXUS_DB_PASSWORD

select format('create role %I', name)
from unnest(array['nexus_engine', :'owner', :'login']) as name
where not exists (select from pg_roles where rolname = name)
\gexec
alter role nexus_engine nologin nosuperuser nocreatedb nocreaterole;
alter role :"owner" login nosuperuser nocreatedb nocreaterole password :'owner_password';
alter role :"login" login nosuperuser nocreatedb nocreaterole password :'login_password';
grant nexus_engine to :"login";

select format('create database %I owner %I', :'database', :'owner')
where not exists (select from pg_database where datname = :'database')
\gexec
-- PostgreSQL lets everybody connect and create temporary tables, and such a table hides the real one of the same name.
revoke connect, temporary on database :"database" from public;
-- The login is named here and not the group, because several databases of one cluster share the group.
grant connect on database :"database" to :"login";
SQL
