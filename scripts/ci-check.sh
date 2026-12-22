#!/usr/bin/env bash
# Linux CI runners. Vitest's per-test timeout doesn't cover worker pool shutdown.
set -euo pipefail

# Shorter deadlines let the regression test exercise the same timeout path.
limit=${1:-300}
[[ $limit =~ ^[1-9][0-9]{0,2}$ ]] && (( limit <= 300 )) || exit 2

# GNU timeout supervises the whole process group. Capture diagnostics before TERM
# and leave another minute for cleanup before the Actions step deadline.
timeout --verbose --kill-after=15s "${limit}s" deno task check &
monitor=$!
trap 'kill -TERM "$monitor" 2>/dev/null || true; exit 1' INT TERM
SECONDS=0
while kill -0 "$monitor" 2>/dev/null; do
  if (( SECONDS >= limit * 9 / 10 )); then
    echo "::warning::Checks still running after ${SECONDS}s (deadline ${limit}s)"
    # Never print command lines or environment variables on a deploy runner.
    # Minimal runner images may lack ps. In /proc/PID/stat the name can contain spaces.
    echo "PID PPID STATE NAME"
    for file in /proc/[0-9]*/stat; do
      IFS= read -r stat 2>/dev/null < "$file" || continue
      read -r state parent group _ <<< "${stat##*) }"
      if [[ $group == "$monitor" ]]; then
        name=${stat#*(}
        echo "${stat%% *} $parent $state ${name%)*}"
      fi
    done
    for file in memory.events memory.current memory.max cpu.stat pids.current; do
      if [[ -r /sys/fs/cgroup/$file ]]; then
        echo "$file"
        cat "/sys/fs/cgroup/$file" || true
      fi
    done
    break
  fi
  sleep 1
done

# Preserve check failures, including timeout (124) and forced termination (137).
wait "$monitor"
