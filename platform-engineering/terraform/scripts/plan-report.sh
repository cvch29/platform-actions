#!/usr/bin/env bash
set -euo pipefail
DIR=$1 RC=$2 OUT=$3 TITLE=$4 EXPECTED=${5:-}
case "$RC" in
  0) echo "has-changes=false" >> "$GITHUB_OUTPUT" ;;
  2) echo "has-changes=true" >> "$GITHUB_OUTPUT" ;;
  *) echo "::error::terraform plan falló (exit $RC)"; exit "$RC" ;;
esac
CHANGES=$(terraform -chdir="$DIR" show -json tfplan | jq -cS '[.resource_changes[]?
  | select(.change.actions != ["no-op"] and .change.actions != ["read"])
  | {address, actions: .change.actions, before: .change.before, after: .change.after, unknown: .change.after_unknown}] | sort_by(.address)')
NOW=$(sha256sum <<< "$CHANGES" | cut -d' ' -f1)
DELETES=$(jq '[.[] | select(.actions | index("delete"))] | length' <<< "$CHANGES")
{ echo "plan-hash=$NOW"; echo "deletes=$DELETES"; } >> "$GITHUB_OUTPUT"
unset CHANGES
{
  echo "### $TITLE"
  [[ "$DELETES" == 0 ]] || echo "⚠️ **Elimina o reemplaza $DELETES recurso(s)**"
  grep -E '^(Plan:|No changes\.|Changes to Outputs:)' "$OUT" | sed 's/^/- /' || true
  echo; echo "<details><summary>Plan</summary>"; echo; echo '```'
  grep -vE '^\s*$' "$OUT" | tail -c 60000
  echo '```'; echo "</details>"
} >> "$GITHUB_STEP_SUMMARY"
if [[ -n "$EXPECTED" && "$EXPECTED" != "$NOW" ]]; then
  echo "::error::El plan cambió desde que se revisó: volver a ejecutar desde el plan"; exit 1
fi
