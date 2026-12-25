#!/usr/bin/env bash
# Runs a command again if it fails, because registries sometimes answer with a passing error.
for wait in 10 20 40; do
  "$@" && exit 0
  echo "Failed. Trying again in ${wait} seconds: $*"
  sleep "$wait"
done
exec "$@"
