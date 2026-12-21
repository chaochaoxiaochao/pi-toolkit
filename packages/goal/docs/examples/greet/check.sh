#!/usr/bin/env bash
set -eu
test -f greet.mjs || { echo 'Missing greet.mjs'; exit 1; }
test -f README.md || { echo 'Missing README.md'; exit 1; }
actual=$(node greet.mjs)
test "$actual" = 'Hello, world!' || { echo 'Wrong default greeting'; exit 1; }
actual=$(node greet.mjs 'Blue Sky')
test "$actual" = 'Hello, Blue Sky!' || { echo 'Wrong named greeting'; exit 1; }
