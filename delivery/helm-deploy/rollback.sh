rollback() {
  local r t
  for (( r = REV - 1; r >= 1; r-- )); do
    t=$(helm get values "$SVC" -n "$NS" --revision "$r" --all -o json 2>/dev/null | jq -r '.image.tag // ""')
    if [[ -n "$t" && "$t" != "$TAG" ]]; then
      echo "::error::$1: vuelvo a la revisión $r ($t)"
      helm rollback "$SVC" "$r" -n "$NS" --server-side=false --wait=legacy --timeout "${TO}s"
      exit 1
    fi
  done
  echo "::error::$1 (no hay una revisión anterior con otra imagen)"
  exit 1
}
