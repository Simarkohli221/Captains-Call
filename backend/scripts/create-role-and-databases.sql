-- Captain's Call: one-time PostgreSQL bootstrap (run as a superuser via psql).
--
-- Creates a least-privilege application role plus the application and test
-- databases owned by it. Safe to run repeatedly:
--   * the role is created if missing, otherwise its password is updated;
--   * each database is created only if it does not exist.
-- Tables are NOT created here — that is the job of the migration runner.
--
-- Required psql variables:
--   app_role      e.g. captains_call
--   app_db        e.g. captains_call
--   test_db       e.g. captains_call_test
-- and the environment variable CC_APP_PASSWORD holding the application
-- role's password (read with \getenv so it never appears on a command line).
--
-- Usage (see scripts/setup-local-db.ps1 for a guided wrapper):
--   $env:CC_APP_PASSWORD = '...'
--   psql -U postgres -h localhost -v app_role=captains_call \
--        -v app_db=captains_call -v test_db=captains_call_test \
--        -f scripts/create-role-and-databases.sql

\set ON_ERROR_STOP on

\getenv app_password CC_APP_PASSWORD
\if :{?app_password}
\else
  \echo 'ERROR: environment variable CC_APP_PASSWORD is not set. Nothing was changed.'
  \quit
\endif

-- Report what already exists BEFORE changing anything.
\echo 'Current state (before changes):'
SELECT 'role' AS kind, :'app_role' AS name,
       CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_role')
            THEN 'already exists: password will be reset' ELSE 'will be created' END AS action
UNION ALL
SELECT 'database', :'app_db',
       CASE WHEN EXISTS (SELECT 1 FROM pg_database WHERE datname = :'app_db')
            THEN 'already exists: left untouched' ELSE 'will be created' END
UNION ALL
SELECT 'database', :'test_db',
       CASE WHEN EXISTS (SELECT 1 FROM pg_database WHERE datname = :'test_db')
            THEN 'already exists: left untouched' ELSE 'will be created' END;

SELECT format(
         'CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L',
         :'app_role', :'app_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_role')
\gexec

SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', :'app_role', :'app_password')
WHERE EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_role')
\gexec

SELECT format('CREATE DATABASE %I OWNER %I ENCODING ''UTF8''', :'app_db', :'app_role')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'app_db')
\gexec

SELECT format('CREATE DATABASE %I OWNER %I ENCODING ''UTF8''', :'test_db', :'app_role')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'test_db')
\gexec

-- Report the outcome.
SELECT d.datname AS database, r.rolname AS owner
FROM pg_database d
JOIN pg_roles r ON r.oid = d.datdba
WHERE d.datname IN (:'app_db', :'test_db')
ORDER BY d.datname;
