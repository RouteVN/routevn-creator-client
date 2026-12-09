#!/bin/bash

set -e

PORT="3001"
RETTANGOLI_PACKAGE_INFO=$(node scripts/resolve-rettangoli-ui-package.js)
IFS=$'\t' read -r RETTANGOLI_PACKAGE_DIR RETTANGOLI_VERSION RETTANGOLI_IS_LOCAL <<< "${RETTANGOLI_PACKAGE_INFO}"

LOCAL_RETTANGOLI_PACKAGE="${RETTANGOLI_PACKAGE_DIR}/package.json"
LOCAL_RETTANGOLI_FILE="${RETTANGOLI_PACKAGE_DIR}/dist/rettangoli-iife-ui.min.js"

RTGL_BIN="node_modules/.bin/rtgl"
RETTANGOLI_DIR="static/public/@rettangoli/ui@${RETTANGOLI_VERSION}/dist"
RETTANGOLI_FILE="${RETTANGOLI_DIR}/rettangoli-iife-ui.min.js"

if [ ! -x "${RTGL_BIN}" ]; then
  echo "Error: local rtgl CLI is missing. Run bun install before watching."
  exit 1
fi

echo "Preparing Android watch assets..."
bun run build:bundle

if [ "${RETTANGOLI_IS_LOCAL}" = true ]; then
  if [ ! -f "${LOCAL_RETTANGOLI_FILE}" ]; then
    echo "Error: local Rettangoli UI bundle is missing at ${LOCAL_RETTANGOLI_FILE}."
    echo "Build the local @rettangoli/ui package before watching Android."
    exit 1
  fi

  mkdir -p "${RETTANGOLI_DIR}"
  cp "${LOCAL_RETTANGOLI_FILE}" "${RETTANGOLI_FILE}"
elif [ ! -f "${RETTANGOLI_FILE}" ]; then
  mkdir -p "${RETTANGOLI_DIR}"

  if [ ! -f "${LOCAL_RETTANGOLI_FILE}" ]; then
    echo "Error: Rettangoli UI bundle is missing from node_modules."
    echo "Run bun install before watching Android."
    exit 1
  fi

  LOCAL_RETTANGOLI_VERSION=$(node -p "require('./${LOCAL_RETTANGOLI_PACKAGE}').version" 2>/dev/null || true)
  if [ "${LOCAL_RETTANGOLI_VERSION}" != "${RETTANGOLI_VERSION}" ]; then
    echo "Error: node_modules has Rettangoli UI v${LOCAL_RETTANGOLI_VERSION:-unknown}, expected v${RETTANGOLI_VERSION}."
    echo "Run bun install before watching Android."
    exit 1
  fi

  cp "${LOCAL_RETTANGOLI_FILE}" "${RETTANGOLI_FILE}"
fi

rm -rf _site
mkdir -p _site
cp -rf static/* _site/

# The debug app opens dev.html from the dev server. It is the Android page
# with the local RouteVN API added to connect-src, so development builds can
# call it, as for Publisher uploads. Packaged builds keep index.html's policy.
LOCAL_API_ORIGIN=$(node -e 'console.log(new URL(process.env.VITE_ROUTEVN_ASSET_STORE_RPC_URL || "http://127.0.0.1:3100").origin)')
sed "s#connect-src #connect-src ${LOCAL_API_ORIGIN} #" static/android/index.html > _site/android/dev.html

# The installed @rettangoli/ui generator; the rtgl CLI can pin an older one.
bun run build:icons
mkdir -p _site/public
cp -f static/public/rtgl-icons.js _site/public/rtgl-icons.js

echo "Building initial Android frontend bundle..."
"${RTGL_BIN}" fe build -s src/setup.android.js

if command -v adb >/dev/null 2>&1; then
  ADB_ARGS=()
  if [ -n "${ANDROID_SERIAL:-}" ]; then
    ADB_ARGS=(-s "${ANDROID_SERIAL}")
  fi

  if adb "${ADB_ARGS[@]}" get-state >/dev/null 2>&1; then
    for REVERSE_PORT in "${PORT}" 8787; do
      if adb "${ADB_ARGS[@]}" reverse "tcp:${REVERSE_PORT}" "tcp:${REVERSE_PORT}" >/dev/null 2>&1; then
        echo "ADB reverse active: tcp:${REVERSE_PORT} -> tcp:${REVERSE_PORT}"
      else
        echo "Warning: failed to configure adb reverse for tcp:${REVERSE_PORT}."
      fi
    done
  else
    echo "No Android device detected for adb reverse. Connect a device or reverse TCP ${PORT} and 8787 manually."
  fi
else
  echo "adb not found. Install Android platform tools or run adb reverse manually."
fi

echo "Android debug app URL: http://127.0.0.1:${PORT}/android/dev.html"
exec "${RTGL_BIN}" fe watch -s src/setup.android.js -p "${PORT}"
