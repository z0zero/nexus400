#!/bin/sh
# Runs the Nexus400 build steps on IBM i from PASE. The steps themselves are CL programs in qclsrc,
# this script only compiles and calls them.
#
#   build/build.sh [-n] spike | build | auth | reset | test | testclean | diag | clean
#
#   -n  print the CL commands and run nothing. This also works on other systems.
#
# Environment: PGMLIB (NEXUS400), DTALIB (NXDATA), OUTLIB and TOOLLIB (QGPL), SPIKELIB (NXSPIKELIB), DATA (*YES), BUILDID (git
# commit), BUSDATE for reset (the day of the data), SCENARIO for test (*ALL), CONFIRM for clean (must be DELETE).
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
PGMLIB=${PGMLIB:-NEXUS400}
DTALIB=${DTALIB:-NXDATA}
DATA=${DATA:-*YES}
OUTLIB=${OUTLIB:-QGPL}
SCENARIO=${SCENARIO:-*ALL}
BUSDATE=${BUSDATE:-}
TOOLLIB=${TOOLLIB:-QGPL}
SPIKELIB=${SPIKELIB:-NXSPIKELIB}
DRY=0

fail() {
  echo "$1" >&2
  exit 2
}

cl() {
  if [ "$DRY" = 1 ]; then
    printf 'system "%s"\n' "$1"
    return 0
  fi
  printf '> %s\n' "$1"
  system "$1"
}

# The names become part of commands, so only plain object names pass.
name() {
  case $2 in
    '' | *[!A-Z0-9_]* | [0-9_]* | ???????????*) fail "$1 is not an object name of at most 10 capitals: $2" ;;
  esac
}

compile_cl() {
  cl "CRTBNDCL PGM($2/$1) SRCSTMF('$ROOT/qclsrc/$3') DFTACTGRP(*NO) ACTGRP(*CALLER) TGTRLS(V7R5M0) DBGVIEW(*SOURCE)"
}

[ "${1:-}" = "-n" ] && { DRY=1; shift; }
STEP=${1:-}
case $STEP in
  spike | build | auth | reset | test | testclean | diag | clean) ;;
  *)
    sed -n '2,11s/^# \{0,1\}//p' "$0" >&2
    exit 2
    ;;
esac
name PGMLIB "$PGMLIB"
name DTALIB "$DTALIB"
name OUTLIB "$OUTLIB"
name TOOLLIB "$TOOLLIB"
name SPIKELIB "$SPIKELIB"
case $SCENARIO in \*ALL | SC-[0-9][0-9][0-9]) ;; *) fail "SCENARIO must be *ALL or a number such as SC-012" ;; esac
case $BUSDATE in '' | [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;; *) fail "BUSDATE must look like 2026-02-13" ;; esac
case $DATA in \*YES | \*NO) ;; *) fail "DATA must be *YES or *NO" ;; esac
[ "$PGMLIB" != "$DTALIB" ] || fail "PGMLIB and DTALIB must differ"
case $ROOT in *\'* | *\"*) fail "The path must not contain quotes: $ROOT" ;; esac
[ "${#ROOT}" -le 200 ] || fail "The path is longer than 200 characters: $ROOT"
if [ "$DRY" = 0 ] && ! command -v system >/dev/null 2>&1; then
  fail "The command 'system' is missing. This is not IBM i PASE, use -n to print the commands."
fi

# A literal shorter than its parameter would leave the rest undefined, so every length is explicit.
ROOTPARM="('$ROOT' (*CHAR 200))"
PGMPARM="('$PGMLIB' (*CHAR 10))"
DTAPARM="('$DTALIB' (*CHAR 10))"

case $STEP in
  spike)
    cl "RUNSQL SQL('create schema $SPIKELIB') COMMIT(*NONE) NAMING(*SQL)"
    cl "RUNSQLSTM SRCSTMF('$ROOT/qrpglesrc/spike/nxspike.sql') COMMIT(*NONE) NAMING(*SQL) DFTRDBCOL($SPIKELIB)"
    cl "CRTSQLRPGI OBJ($SPIKELIB/NXSPIKE) SRCSTMF('$ROOT/qrpglesrc/spike/nxspike.pgm.sqlrpgle') COMMIT(*CS) OBJTYPE(*MODULE) OUTPUT(*PRINT) RPGPPOPT(*LVL2) TGTRLS(V7R5M0) CLOSQLCSR(*ENDACTGRP) DATFMT(*ISO) DFTRDBCOL($SPIKELIB) DBGVIEW(*SOURCE) CVTCCSID(*JOB)"
    cl "CRTPGM PGM($SPIKELIB/NXSPIKE) MODULE($SPIKELIB/NXSPIKE) ACTGRP(NXAG) TGTRLS(V7R5M0)"
    cl "CALL PGM($SPIKELIB/NXSPIKE)"
    ;;
  build)
    BUILDID=${BUILDID:-$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)}
    case $BUILDID in *[!A-Za-z0-9._-]*) fail "BUILDID has characters other than letters, digits, dot, dash and underscore" ;; esac
    [ "${#BUILDID}" -le 40 ] || fail "BUILDID is longer than 40 characters"
    compile_cl NXBUILD $TOOLLIB nxbuild.pgm.clle
    cl "CALL PGM($TOOLLIB/NXBUILD) PARM($ROOTPARM $PGMPARM $DTAPARM ('$BUILDID' (*CHAR 40)) ('$DATA' (*CHAR 4)))"
    ;;
  auth)
    cl "CALL PGM($PGMLIB/NXAUTH) PARM($ROOTPARM $PGMPARM $DTAPARM)"
    ;;
  reset)
    cl "CALL PGM($PGMLIB/NXRESET) PARM($ROOTPARM $PGMPARM $DTAPARM ('${BUSDATE:- }' (*CHAR 10)))"
    ;;
  test)
    cl "CALL PGM($PGMLIB/NXTEST) PARM($ROOTPARM $PGMPARM $DTAPARM ('$SCENARIO' (*CHAR 6)))"
    ;;
  testclean)
    cl "CALL PGM($PGMLIB/NXTCLN) PARM($ROOTPARM $PGMPARM $DTAPARM)"
    ;;
  diag)
    cl "CALL PGM($PGMLIB/NXDIAG) PARM($DTAPARM ('$OUTLIB' (*CHAR 10)) $PGMPARM)"
    ;;
  clean)
    [ "${CONFIRM:-}" = DELETE ] || fail "clean deletes $PGMLIB and $DTALIB with all records. Set CONFIRM=DELETE."
    compile_cl NXCLEAN $TOOLLIB nxclean.pgm.clle
    cl "CALL PGM($TOOLLIB/NXCLEAN) PARM($PGMPARM $DTAPARM ('$CONFIRM' (*CHAR 6)))"
    cl "DLTPGM PGM($TOOLLIB/NXCLEAN)"
    ;;
esac
