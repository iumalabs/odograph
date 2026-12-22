#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export PATH="$tmp:$PATH"
cat > "$tmp/deno" <<'STUB'
#!/usr/bin/env bash
[[ $* == "task check" ]] || exit 3
case "$scenario" in
  pass) exit 0 ;;
  fail) exit 42 ;;
  stall) echo "All test files passed"; exec sleep 30 ;;
esac
STUB
chmod +x "$tmp/deno"

for scenario in pass fail stall; do
  export scenario
  status=0
  bash scripts/ci-check.sh 2 > "$tmp/log" 2>&1 && echo deploy >> "$tmp/log" || status=$?
  case "$scenario" in
    pass) grep -qx deploy "$tmp/log" ;;
    fail) [[ $status == 42 ]] ;;
    stall)
      [[ $status == 124 ]]
      grep -q '::warning::Checks still running' "$tmp/log"
      grep -q 'sleep' "$tmp/log"
      ;;
  esac
  if [[ $scenario != pass ]] && grep -qx deploy "$tmp/log"; then exit 1; fi
done
