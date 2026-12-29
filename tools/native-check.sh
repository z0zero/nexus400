#!/usr/bin/env bash
# Runs every check of the IBM i sources that needs no IBM i.
#
# Usage: tools/native-check.sh [--so PATH] [--skip-order] [--skip-scenarios]
#
#   --so PATH         sourceorbit command, default: so on the PATH
#                     (npm install -g @ibm/sourceorbit@1.4.1)
#   --skip-order      leave out the comparison with sourceorbit and say so in the summary
#   --skip-scenarios  leave out the interpreted scenarios, which need PostgreSQL 16 programs
#
# Needs bash, Node.js 22 and Python 3. Writes only tools/rpgrun/results, which git ignores.
# Every check runs, also after a failure.
# Exit codes: 0 all checks passed, 1 a check failed, 2 wrong usage or a missing tool.
set -uo pipefail

usage() { sed -n '4,9s/^# \{0,1\}//p' "$0" >&2; exit 2; }

so=so
order=yes
scenarios=yes
while [ $# -gt 0 ]; do
  case "$1" in
    --so) [ $# -ge 2 ] || usage; so=$2; shift 2 ;;
    --skip-order) order=no; shift ;;
    --skip-scenarios) scenarios=no; shift ;;
    *) usage ;;
  esac
done
# A relative path must still name the same file after the change of directory below.
case "$so" in */*) so=$(realpath -- "$so") || exit 2 ;; esac
cd "$(dirname "$0")/.." || exit 2

need() { command -v "$1" >/dev/null || { echo "$1 is missing. $2" >&2; exit 2; }; }
need node "Install Node.js 22."
need python3 "Install Python 3."
[ "$order" = no ] || need "$so" "Install @ibm/sourceorbit@1.4.1, or pass --so or --skip-order."

results=()
failed=0
run() {
  local name=$1 outcome=passed
  shift
  echo "== $name"
  "$@" || { outcome=FAILED; failed=1; }
  results+=("$outcome  $name")
  echo
}

checker_tests() (cd tools/rpgcheck && node --test --test-reporter=dot)
runner_tests() (cd tools/rpgrun && node --test --test-reporter=dot)

run "sources: RPG, SQL, DDS, CL and binder source" node tools/rpgcheck/cli.mjs check --strict
run "tests of the checker and interpreter" checker_tests
run "rule modules against the vectors, interpreted" node tools/rpgcheck/cli.mjs run-vectors
run "generated vectors are current" python3 tools/rules/build_vectors.py --check
run "generated seed, message and DDL files are current" python3 tools/seed/build_native_seed.py --check
run "scenario tests are current" python3 tools/seed/build_native_tests.py --check
run "tests of the evidence manifest" python3 -B tools/evidence/test_native_manifest.py
run "manifests in evidence/native, if there are any" python3 tools/evidence/native_manifest.py check
run "shell syntax of the build script" bash -n native/ibmi/build/build.sh
if [ "$order" = yes ]; then
  run "build order against sourceorbit" node native/ibmi/build/check-order.mjs --check --so "$so"
else
  results+=("SKIPPED build order against sourceorbit")
fi
if [ "$scenarios" = yes ]; then
  run "tests of the stand-in runner" runner_tests
  run "contract scenarios, interpreted on a PostgreSQL stand-in" node tools/rpgrun/cli.mjs run-scenarios --require-all
  run "test programs of NXTEST, interpreted on a PostgreSQL stand-in" node tools/rpgrun/cli.mjs run-tests
else
  results+=("SKIPPED contract scenarios and test programs, interpreted on a PostgreSQL stand-in")
fi

echo "== Summary"
printf '%s\n' "${results[@]}"
echo "Static checks and an interpreter for a subset of RPG. Nothing was compiled or run on IBM i."
exit "$failed"
