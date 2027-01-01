#!/usr/bin/env bash
# One run of the rates job. GitHub starts scheduled runs hours late and skips many (1 Jan 2027: one run at 05:28 Nepal, then none
# by 13:00, so that day's gold rate was missed). So a run that starts at any time of the Nepal day before the rate is out does not
# give up: it waits, looks every ten minutes from 10:40 until the day's gold rate is in (16:00 at the latest), and when its own
# time is nearly up it starts the next run to go on. Env: LIVE=1 saves to the "rates" branch; WAIT=1 allows waiting.
set -u
DIR=${RUNNER_TEMP:?}/r; mkdir -p "$DIR"; F=$DIR/rates.json; export STATE=$DIR/state
HERE=$(cd "$(dirname "$0")" && pwd)
OPEN=180 FIRST=640 LAST=960 MAXRUN=${MAXRUN:-19200}   # 03:00, 10:40, 16:00 in minutes of the Nepal day; 5 h 20 min in seconds
T0=$(date +%s)
npt() { echo $(( ($(date +%s) / 60 + 345) % 1440 )); }
load() { if git fetch -q --depth=1 origin rates; then git show FETCH_HEAD:rates.json > "$F"; fi; }
save() {
  [ "${LIVE:-}" = 1 ] || { echo "dry run: not saved"; return 0; }
  local parent="" blob tree commit
  if git ls-remote --exit-code origin refs/heads/rates >/dev/null; then
    git fetch -q --depth=1 origin rates || return 1
    if git show FETCH_HEAD:rates.json | cmp -s - "$F"; then echo "no change"; return 0; fi
    parent="-p $(git rev-parse FETCH_HEAD)"
  fi
  blob=$(git hash-object -w "$F") && tree=$(printf '100644 blob %s\trates.json\n' "$blob" | git mktree) \
    && commit=$(git commit-tree "$tree" $parent -m "rates $(TZ=Asia/Kathmandu date +%F)") && git push -q origin "$commit:refs/heads/rates" && echo "saved"
}
while :; do
  ok=1; echo waiting > "$STATE"
  load; node "$HERE/rates.mjs" "$F" || ok=0
  save || { ok=0; echo "::warning::could not save, will try again"; }
  m=$(npt); echo "Nepal $((m/60)):$(printf %02d $((m%60))), today's gold: $(cat "$STATE")"
  if [ $ok = 1 ] && [ "$(cat "$STATE")" = done ]; then exit 0; fi
  if [ "${WAIT:-}" != 1 ] || [ $m -lt $OPEN ] || [ $m -ge $LAST ]; then [ $ok = 1 ]; exit; fi
  s=600; [ $m -lt $FIRST ] && s=$(( (FIRST - m) * 60 ))
  left=$(( MAXRUN - ($(date +%s) - T0) ))
  if [ $left -le 0 ] || { [ $s -gt $left ] && [ $s -le 600 ]; }; then
    echo "handing over to a new run"; gh workflow run rates.yml --ref main -f go_on=1 2>/dev/null \
      || gh api -X POST "repos/$GITHUB_REPOSITORY/actions/workflows/rates.yml/dispatches" -f ref=main -f 'inputs[go_on]=1'; exit
  fi
  [ $s -gt $left ] && s=$left
  echo "next look in $((s/60)) min"; sleep "$s"
done
