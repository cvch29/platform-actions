#!/usr/bin/env bash
set -euo pipefail

API_URL="${GITHUB_API_URL:-https://api.github.com}"; API_URL="${API_URL%/}"
GRAPHQL_URL="${GITHUB_GRAPHQL_URL:-$API_URL/graphql}"
TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"

die() { echo "github-api: $*" >&2; exit 1; }
command -v curl >/dev/null || die "falta curl"
command -v jq >/dev/null || die "falta jq"
[[ -n "$TOKEN" ]] || die "falta GH_TOKEN o GITHUB_TOKEN"

TMPD=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/github-api.XXXXXX")
trap 'rm -rf "$TMPD"' EXIT
( umask 077; printf 'Authorization: Bearer %s\n' "$TOKEN" > "$TMPD/auth" )

uri() { jq -rn --arg v "$1" '$v | @uri'; }

request() {
  local method=$1 url=$2 body=${3:-} accept=${4:-application/vnd.github+json} ctype=${5:-application/json} out=${6:-$TMPD/body}
  local args=(-sS -L -X "$method" -o "$out" -D "$TMPD/hdr" -w '%{http_code}' -H "@$TMPD/auth"
    -H "Accept: $accept" -H "X-GitHub-Api-Version: 2022-11-28" -H "User-Agent: platform-actions-github-api")
  if [[ -n "$body" ]]; then args+=(-H "Content-Type: $ctype" --data-binary "@$body")
  elif [[ "$method" =~ ^(POST|PUT|PATCH)$ ]]; then args+=(-H "Content-Length: 0")
  fi
  [[ "$method" != "GET" ]] || args+=(--retry 3 --retry-delay 2)
  CODE=$(curl "${args[@]}" "$url") || CODE=${CODE:-000}
  [[ "$CODE" =~ ^[0-9]{3}$ ]] || CODE=000
}

fail_http() {
  local msg=""
  [[ ! -s "$TMPD/body" ]] || msg=$(jq -r '[.message // empty, (.errors // [] | .[]? | if type == "object" then (.message // .code // empty) else . end)] | join(" · ")' "$TMPD/body" 2>/dev/null || head -c 300 "$TMPD/body")
  echo "github-api: HTTP $CODE $1 ${2#"$API_URL"/}: ${msg:-sin detalle}" >&2
  exit 1
}

ok() { [[ "$CODE" =~ ^2 ]]; }

next_link() { { tr -d '\r' < "$TMPD/hdr" | grep -i '^link:' || true; } | tail -1 | tr ',' '\n' | sed -n 's/.*<\([^>]*\)>; *rel="next".*/\1/p'; }

download_asset() {
  local res code loc
  res=$(curl -sS -o "$2" -D "$TMPD/hdr" -w '%{http_code} %{redirect_url}' -H "@$TMPD/auth" -H "Accept: application/octet-stream" \
    -H "X-GitHub-Api-Version: 2022-11-28" -H "User-Agent: platform-actions-github-api" --retry 3 --retry-delay 2 \
    "$API_URL/repos/$REPO/releases/assets/$1") || res="000 "
  code=${res%% *}; loc=${res#* }
  if [[ "$code" =~ ^30[1278]$ && -n "$loc" ]]; then
    code=$(curl -sS -L -o "$2" -w '%{http_code}' --retry 3 --retry-delay 2 "$loc") || code=000
  fi
  CODE=$code
  [[ "$CODE" =~ ^2 ]] || { mv -f "$2" "$TMPD/body" 2>/dev/null || true; fail_http GET "$API_URL/repos/$REPO/releases/assets/$1"; }
}

cmd_api() {
  local method="" accept="" input="" paginate=0 jqx="" silent=0 path="" f k v json url sep
  local fields=()
  while (($#)); do
    case "$1" in
      -X|--method) method=$2; shift 2 ;;
      -H|--header)
        [[ "$2" =~ ^[Aa]ccept:\ *(.+)$ ]] || die "cabecera no soportada: $2"
        accept="${BASH_REMATCH[1]}"; shift 2 ;;
      -f|--raw-field) fields+=("s:$2"); shift 2 ;;
      -F|--field) fields+=("t:$2"); shift 2 ;;
      --input) input=$2; shift 2 ;;
      --paginate) paginate=1; shift ;;
      -q|--jq) jqx=$2; shift 2 ;;
      --silent) silent=1; shift ;;
      -*) die "opción no soportada: $1" ;;
      *) [[ -z "$path" ]] || die "ruta duplicada: $1"; path=$1; shift ;;
    esac
  done
  [[ -n "$path" ]] || die "falta la ruta"
  [[ -n "$method" ]] || { if [[ -n "$input" || ${#fields[@]} -gt 0 ]]; then method=POST; else method=GET; fi; }
  method=$(tr '[:lower:]' '[:upper:]' <<<"$method")

  if [[ "$path" == "graphql" ]]; then url="$GRAPHQL_URL"; method=POST
  elif [[ "$path" =~ ^https:// ]]; then url="$path"
  else url="$API_URL/${path#/}"
  fi

  local body=""
  if [[ -n "$input" ]]; then
    body="$TMPD/input"
    if [[ "$input" == "-" ]]; then cat > "$body"; else cp "$input" "$body"; fi
  elif ((${#fields[@]})); then
    if [[ "$method" == "GET" ]]; then
      for f in "${fields[@]}"; do
        k=${f:2}; v=${k#*=}; k=${k%%=*}
        if [[ "$url" == *\?* ]]; then sep="&"; else sep="?"; fi
        url+="$sep$(uri "$k")=$(uri "$v")"
      done
    else
      json='{}'
      for f in "${fields[@]}"; do
        k=${f:2}; v=${k#*=}; k=${k%%=*}
        if [[ "${f:0:1}" == "t" && "$v" =~ ^(true|false|null|-?[0-9]+)$ ]]; then
          json=$(jq -c --arg k "$k" --argjson v "$v" '. + {($k): $v}' <<<"$json")
        else
          json=$(jq -c --arg k "$k" --arg v "$v" '. + {($k): $v}' <<<"$json")
        fi
      done
      body="$TMPD/input"; printf '%s' "$json" > "$body"
    fi
  fi

  local page=0 pages=()
  while :; do
    request "$method" "$url" "$body" "${accept:-application/vnd.github+json}"
    ok || fail_http "$method" "$url"
    if [[ "$path" == "graphql" ]] && jq -e '(.errors // []) | length > 0' "$TMPD/body" >/dev/null 2>&1; then
      echo "github-api: GraphQL: $(jq -r '[.errors[].message] | join(" · ")' "$TMPD/body")" >&2; exit 1
    fi
    page=$((page + 1))
    if ((silent)); then :
    elif [[ -n "$jqx" ]]; then [[ ! -s "$TMPD/body" ]] || jq -r "$jqx" "$TMPD/body"
    elif ((paginate)); then cp "$TMPD/body" "$TMPD/page.$page"; pages+=("$TMPD/page.$page")
    else cat "$TMPD/body"
    fi
    ((paginate)) || break
    url=$(next_link); [[ -n "$url" ]] || break
    body=""
    method=GET
  done
  if ((paginate && !silent)) && [[ -z "$jqx" ]] && ((${#pages[@]})); then
    jq -s 'if all(.[]; type == "array") then add else . end' "${pages[@]}"
  fi
}

need_repo() { [[ "${REPO:-}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "--repo OWNER/REPO obligatorio"; }

release_json() {
  request GET "$API_URL/repos/$REPO/releases/tags/$(uri "$1")"
  if ok; then cp "$TMPD/body" "$TMPD/release.json"; return 0; fi
  [[ "$CODE" == "404" ]] || fail_http GET "$API_URL/repos/$REPO/releases/tags/$1"
  request GET "$API_URL/repos/$REPO/releases?per_page=100"
  ok || fail_http GET "$API_URL/repos/$REPO/releases"
  jq -e --arg t "$1" '[.[] | select(.tag_name == $t)][0] // empty' "$TMPD/body" > "$TMPD/release.json" 2>/dev/null
}

cmd_release() {
  local sub=${1:-}; shift || true
  local tag="" dir="" title="" notes="" notes_file="" jqx="" pre=false latest="" verify=0 files=() patterns=()
  if [[ "$sub" != "finals" ]]; then tag=${1:-}; shift || true; fi
  while (($#)); do
    case "$1" in
      --repo) REPO=$2; shift 2 ;;
      --dir) dir=$2; shift 2 ;;
      --pattern) patterns+=("$2"); shift 2 ;;
      --title) title=$2; shift 2 ;;
      --notes) notes=$2; shift 2 ;;
      --notes-file) notes_file=$2; shift 2 ;;
      --jq) jqx=$2; shift 2 ;;
      --prerelease) pre=true; shift ;;
      --latest=false) latest=false; shift ;;
      --latest) latest=true; shift ;;
      --verify-tag) verify=1; shift ;;
      --clobber) shift ;;
      -*) die "release: opción no soportada: $1" ;;
      *) files+=("$1"); shift ;;
    esac
  done
  need_repo
  case "$sub" in
    view)
      [[ -n "$tag" ]] || die "release view: falta TAG"
      release_json "$tag" || { echo "github-api: no existe el Release $tag en $REPO" >&2; exit 1; }
      if [[ -n "$jqx" ]]; then jq -r "$jqx" "$TMPD/release.json"; else cat "$TMPD/release.json"; fi ;;
    finals)
      request GET "$API_URL/repos/$REPO/releases?per_page=100"
      ok || fail_http GET "$API_URL/repos/$REPO/releases"
      jq -r '.[] | select((.draft | not) and (.prerelease | not)) | .tag_name' "$TMPD/body" ;;
    download)
      [[ -n "$tag" && -n "$dir" ]] || die "release download: TAG y --dir obligatorios"
      release_json "$tag" || { echo "github-api: no existe el Release $tag en $REPO" >&2; exit 1; }
      mkdir -p "$dir"
      local n=0 id name p match
      while IFS=$'\t' read -r id name; do
        [[ -n "$id" ]] || continue
        match=0
        if ((${#patterns[@]} == 0)); then match=1; else
          for p in "${patterns[@]}"; do
            # shellcheck disable=SC2053 # glob intencional (--pattern)
            [[ "$name" == $p ]] && { match=1; break; }
          done
        fi
        ((match)) || continue
        [[ "$name" != */* && "$name" != .* && -n "$name" ]] || die "nombre de asset no válido: $name"
        download_asset "$id" "$dir/$name"
        n=$((n + 1))
      done < <(jq -r '.assets[] | [.id, .name] | @tsv' "$TMPD/release.json")
      ((n > 0)) || die "release download: ningún asset de $tag coincide con ${patterns[*]:-*}"
      echo "github-api: $n asset(s) de $tag en $dir" >&2 ;;
    create)
      [[ -n "$tag" ]] || die "release create: falta TAG"
      if ((verify)); then
        request GET "$API_URL/repos/$REPO/git/ref/tags/$(uri "$tag")"
        ok || die "release create: no existe el tag $tag (--verify-tag)"
      fi
      local body_txt="$notes"; [[ -z "$notes_file" ]] || body_txt=$(cat "$notes_file")
      [[ -n "$latest" ]] || { if [[ "$pre" == "true" ]]; then latest=false; else latest=true; fi; }
      local f
      for f in ${files[@]+"${files[@]}"}; do [[ -f "$f" ]] || die "release create: no existe el archivo $f"; done
      local draft=false; ((${#files[@]} == 0)) || draft=true
      jq -n --arg t "$tag" --arg n "${title:-$tag}" --arg b "$body_txt" --argjson pre "$pre" --argjson d "$draft" --arg l "$latest" \
        '{tag_name: $t, name: $n, body: $b, prerelease: $pre, draft: $d, make_latest: $l}' > "$TMPD/create.json"
      request POST "$API_URL/repos/$REPO/releases" "$TMPD/create.json"
      ok || fail_http POST "$API_URL/repos/$REPO/releases"
      cp "$TMPD/body" "$TMPD/release.json"
      local rid upload; rid=$(jq -r .id "$TMPD/release.json"); upload=$(jq -r '.upload_url | sub("\\{.*$"; "")' "$TMPD/release.json")
      for f in ${files[@]+"${files[@]}"}; do
        request POST "$upload?name=$(uri "$(basename "$f")")" "$f" "application/vnd.github+json" "application/octet-stream"
        ok || fail_http POST "$upload ($(basename "$f"))"
      done
      if [[ "$draft" == "true" ]]; then
        jq -n --arg l "$latest" '{draft: false, make_latest: $l}' > "$TMPD/pub.json"
        request PATCH "$API_URL/repos/$REPO/releases/$rid" "$TMPD/pub.json"
        ok || fail_http PATCH "$API_URL/repos/$REPO/releases/$rid"
      fi
      jq -r .html_url "$TMPD/body" ;;
    upload)
      [[ -n "$tag" ]] || die "release upload: falta TAG"
      ((${#files[@]} > 0)) || die "release upload: indica al menos un archivo"
      local f
      for f in "${files[@]}"; do [[ -f "$f" ]] || die "release upload: no existe el archivo $f"; done
      release_json "$tag" || die "release upload: no existe el Release $tag en $REPO"
      local up aid; up=$(jq -r '.upload_url | sub("\\{.*$"; "")' "$TMPD/release.json")
      cp "$TMPD/release.json" "$TMPD/release-up.json"
      for f in "${files[@]}"; do
        aid=$(jq -r --arg n "$(basename "$f")" '.assets[] | select(.name == $n) | .id' "$TMPD/release-up.json")
        if [[ -n "$aid" ]]; then
          request DELETE "$API_URL/repos/$REPO/releases/assets/$aid"
          ok || fail_http DELETE "$API_URL/repos/$REPO/releases/assets/$aid"
        fi
        request POST "$up?name=$(uri "$(basename "$f")")" "$f" "application/vnd.github+json" "application/octet-stream"
        ok || fail_http POST "$up ($(basename "$f"))"
      done
      echo "github-api: ${#files[@]} asset(s) en $tag" >&2 ;;
    *) die "release: subcomando no soportado: $sub (view | finals | download | create | upload)" ;;
  esac
}

case "${1:-}" in
  release) shift; cmd_release "$@" ;;
  "") die "uso: github-api.sh [opciones] RUTA | release …" ;;
  *) cmd_api "$@" ;;
esac
