#!/usr/bin/env bash
# Runs the bot and restarts it if it crashes, until this job's time budget
# is used up. Exit code 0 from the bot = planned stop (handoff done),
# 2 = fatal config error (e.g. bad token) - neither is restarted.
set -u

: "${JOB_START_S:=$(date +%s)}"
export JOB_START_S
RUN_MINUTES="${RUN_MINUTES:-345}"
deadline=$((JOB_START_S + RUN_MINUTES * 60))
crashes=()

while :; do
  node src/index.js
  code=$?
  if [ "$code" -eq 0 ]; then
    echo "bot stopped normally"
    exit 0
  fi
  if [ "$code" -eq 2 ]; then
    echo "bot can't start (config error) - not restarting"
    exit 1
  fi

  now=$(date +%s)
  if [ $((deadline - now)) -lt 300 ]; then
    echo "bot exited with $code near the end of this run - stopping"
    exit 0
  fi
  # Give up after 5 crashes within 10 minutes; the scheduled safety net
  # will start a fresh run later.
  crashes+=("$now")
  recent=0
  for t in "${crashes[@]}"; do
    if [ $((now - t)) -lt 600 ]; then recent=$((recent + 1)); fi
  done
  if [ "$recent" -ge 5 ]; then
    echo "bot keeps crashing - giving up on this run"
    exit 1
  fi
  echo "bot exited with $code - restarting in 10s"
  sleep 10
done
