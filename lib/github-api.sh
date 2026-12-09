#!/usr/bin/env bash
# github-api.sh — cliente mínimo de la API REST / GraphQL de GitHub (curl + jq). Reemplaza a GitHub CLI (gh)
# en las actions y workflows de plataforma: sin binario extra en el runner, versión fija con el repo y cada
# llamada visible como endpoint REST.
#
# Uso desde un paso de una action de platform-actions (el repo completo se descarga junto a la action):
#   github_api() { bash "$GITHUB_ACTION_PATH/../../lib/github-api.sh" "$@"; }
# Desde un workflow: action shared/github-api (exporta GITHUB_API_SH) y
#   github_api() { bash "$GITHUB_API_SH" "$@"; }
#
# Token: GH_TOKEN o GITHUB_TOKEN. Servidor: GITHUB_API_URL / GITHUB_GRAPHQL_URL (GHES / GHE.com) o api.github.com.
#
# REST / GraphQL (mismas opciones que se usaban de `gh api`):
#   github_api [-X METHOD] [-H "Accept: …"] [-f k=v] [-F k=v] [--input FILE|-] [--paginate] [--jq EXPR] [--silent] PATH
#     -f   campo string; -F campo tipado (true / false / null / entero); con GET van como query string
#     sin -X: POST si hay campos o --input, si no GET. --jq aplica `jq -r` (por página con --paginate)
#     PATH "graphql" = POST al endpoint GraphQL (falla si la respuesta trae errors)
#   Error HTTP (>= 400): mensaje a stderr ("HTTP <código> <método> <ruta>: <message>") y salida 1; nada por stdout.
#
# Releases:
#   github_api release view TAG --repo O/R [--jq EXPR]     JSON del Release (incluye drafts); sale 1 si no existe
#   github_api release finals --repo O/R                   tags de Releases publicados (sin draft ni pre-release), recientes primero (máx. 100)
#   github_api release download TAG --repo O/R --dir D [--pattern GLOB]...   descarga assets (todos si no hay --pattern)
#   github_api release create TAG --repo O/R --title T (--notes S | --notes-file F) [--prerelease] [--latest=false] [--verify-tag] [ARCHIVO...]
#   github_api release publish TAG --repo O/R              quita draft / pre-release y marca Latest; imprime la URL
# Pull requests:
#   github_api pr find --repo O/R --base B --head H [--include-merged]   URL del PR abierto (o fusionado) o vacío
#   github_api pr create --repo O/R --base B --head H --title T (--body S | --body-file F) [--draft]   imprime la URL
#   github_api pr auto-merge URL|N --repo O/R [--method squash|merge|rebase]
#   github_api pr comment N --repo O/R --body S
# Labels:
#   github_api label ensure NOMBRE --repo O/R --color RRGGBB [--description S]   crea o actualiza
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
# El token va en un archivo de cabeceras (no en la línea de comandos: no aparece en ps)
( umask 077; printf 'Authorization: Bearer %s\n' "$TOKEN" > "$TMPD/auth" )

uri() { jq -rn --arg v "$1" '$v | @uri'; }

# request METHOD URL [BODY_FILE] [ACCEPT] [CONTENT_TYPE] [OUT_FILE] → CODE; cuerpo en OUT_FILE ($TMPD/body), cabeceras en $TMPD/hdr
request() {
  local method=$1 url=$2 body=${3:-} accept=${4:-application/vnd.github+json} ctype=${5:-application/json} out=${6:-$TMPD/body}
  local args=(-sS -L -X "$method" -o "$out" -D "$TMPD/hdr" -w '%{http_code}' -H "@$TMPD/auth"
    -H "Accept: $accept" -H "X-GitHub-Api-Version: 2022-11-28" -H "User-Agent: platform-actions-github-api")
  if [[ -n "$body" ]]; then args+=(-H "Content-Type: $ctype" --data-binary "@$body")
  elif [[ "$method" =~ ^(POST|PUT|PATCH)$ ]]; then args+=(-H "Content-Length: 0")
  fi
  # Reintentos solo en lecturas (429 / 5xx / red): una escritura repetida podría duplicar el efecto
  [[ "$method" != "GET" ]] || args+=(--retry 3 --retry-delay 2)
  CODE=$(curl "${args[@]}" "$url") || CODE=${CODE:-000}
  [[ "$CODE" =~ ^[0-9]{3}$ ]] || CODE=000
}

fail_http() {   # METHOD URL
  local msg=""
  [[ ! -s "$TMPD/body" ]] || msg=$(jq -r '[.message // empty, (.errors // [] | .[]? | if type == "object" then (.message // .code // empty) else . end)] | join(" · ")' "$TMPD/body" 2>/dev/null || head -c 300 "$TMPD/body")
  echo "github-api: HTTP $CODE $1 ${2#"$API_URL"/}: ${msg:-sin detalle}" >&2
  exit 1
}

ok() { [[ "$CODE" =~ ^2 ]]; }

next_link() { { tr -d '\r' < "$TMPD/hdr" | grep -i '^link:' || true; } | tail -1 | tr ',' '\n' | sed -n 's/.*<\([^>]*\)>; *rel="next".*/\1/p'; }

# Asset de un Release: la API responde 302 a un almacenamiento externo; esa segunda descarga va SIN token
download_asset() {   # ID DESTINO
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

# ------------------------------------------------------------------ REST / GraphQL genérico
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
    body=""   # las páginas siguientes son GET sin cuerpo
    method=GET
  done
  # --paginate sin --jq: une las páginas (arrays) en un solo JSON
  if ((paginate && !silent)) && [[ -z "$jqx" ]] && ((${#pages[@]})); then
    jq -s 'if all(.[]; type == "array") then add else . end' "${pages[@]}"
  fi
}

# ------------------------------------------------------------------ helpers de subcomandos
need_repo() { [[ "${REPO:-}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die "--repo OWNER/REPO obligatorio"; }

release_json() {   # TAG → JSON del Release en $TMPD/release.json (incluye drafts); 1 si no existe
  request GET "$API_URL/repos/$REPO/releases/tags/$(uri "$1")"
  if ok; then cp "$TMPD/body" "$TMPD/release.json"; return 0; fi
  [[ "$CODE" == "404" ]] || fail_http GET "$API_URL/repos/$REPO/releases/tags/$1"
  # Los drafts no se resuelven por tag: se buscan en la primera página (los drafts aparecen primero)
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
      --clobber) shift ;;   # compatibilidad: siempre se sobrescribe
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
      # Con assets se crea como draft, se suben y recién entonces se publica (nunca queda publicado a medias)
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
    publish)
      [[ -n "$tag" ]] || die "release publish: falta TAG"
      release_json "$tag" || { echo "github-api: no existe el Release $tag en $REPO" >&2; exit 1; }
      jq -n '{draft: false, prerelease: false, make_latest: "true"}' > "$TMPD/pub.json"
      request PATCH "$API_URL/repos/$REPO/releases/$(jq -r .id "$TMPD/release.json")" "$TMPD/pub.json"
      ok || fail_http PATCH "$API_URL/repos/$REPO/releases"
      jq -r .html_url "$TMPD/body" ;;
    *) die "release: subcomando no soportado: $sub (view | finals | download | create | publish)" ;;
  esac
}

pr_number() { local x=${1##*/}; [[ "$x" =~ ^[0-9]+$ ]] || die "PR no válido: $1"; echo "$x"; }

cmd_pr() {
  local sub=${1:-}; shift || true
  local target="" base="" head="" title="" body="" body_file="" draft=false merged=0 mmethod=SQUASH
  if [[ "$sub" =~ ^(auto-merge|comment)$ ]]; then target=${1:-}; shift || true; fi
  while (($#)); do
    case "$1" in
      --repo) REPO=$2; shift 2 ;;
      --base) base=$2; shift 2 ;;
      --head) head=$2; shift 2 ;;
      --title) title=$2; shift 2 ;;
      --body) body=$2; shift 2 ;;
      --body-file) body_file=$2; shift 2 ;;
      --draft) draft=true; shift ;;
      --include-merged) merged=1; shift ;;
      --method) mmethod=$(tr '[:lower:]' '[:upper:]' <<<"$2"); shift 2 ;;
      *) die "pr: opción no soportada: $1" ;;
    esac
  done
  need_repo
  case "$sub" in
    find)
      [[ -n "$base" && -n "$head" ]] || die "pr find: --base y --head obligatorios"
      local state=open; ((merged == 0)) || state=all
      request GET "$API_URL/repos/$REPO/pulls?state=$state&per_page=100&base=$(uri "$base")&head=$(uri "${REPO%%/*}:$head")"
      ok || fail_http GET "$API_URL/repos/$REPO/pulls"
      jq -r '[.[] | select(.state == "open" or .merged_at != null)][0].html_url // ""' "$TMPD/body" ;;
    create)
      [[ -n "$base" && -n "$head" && -n "$title" ]] || die "pr create: --base, --head y --title obligatorios"
      [[ -z "$body_file" ]] || body=$(cat "$body_file")
      jq -n --arg t "$title" --arg h "$head" --arg b "$base" --arg body "$body" --argjson d "$draft" \
        '{title: $t, head: $h, base: $b, body: $body, draft: $d}' > "$TMPD/pr.json"
      request POST "$API_URL/repos/$REPO/pulls" "$TMPD/pr.json"
      ok || fail_http POST "$API_URL/repos/$REPO/pulls"
      jq -r .html_url "$TMPD/body" ;;
    auto-merge)
      [[ "$mmethod" =~ ^(SQUASH|MERGE|REBASE)$ ]] || die "pr auto-merge: --method squash | merge | rebase"
      local n node; n=$(pr_number "$target")
      request GET "$API_URL/repos/$REPO/pulls/$n"
      ok || fail_http GET "$API_URL/repos/$REPO/pulls/$n"
      node=$(jq -r .node_id "$TMPD/body")
      jq -n --arg id "$node" --arg m "$mmethod" '{query: "mutation($id: ID!, $m: PullRequestMergeMethod!) { enablePullRequestAutoMerge(input: {pullRequestId: $id, mergeMethod: $m}) { clientMutationId } }", variables: {id: $id, m: $m}}' > "$TMPD/q.json"
      request POST "$GRAPHQL_URL" "$TMPD/q.json"
      ok || fail_http POST "$GRAPHQL_URL"
      if jq -e '(.errors // []) | length > 0' "$TMPD/body" >/dev/null; then
        echo "github-api: auto-merge: $(jq -r '[.errors[].message] | join(" · ")' "$TMPD/body")" >&2; exit 1
      fi ;;
    comment)
      local n; n=$(pr_number "$target")
      jq -n --arg b "$body" '{body: $b}' > "$TMPD/c.json"
      request POST "$API_URL/repos/$REPO/issues/$n/comments" "$TMPD/c.json"
      ok || fail_http POST "$API_URL/repos/$REPO/issues/$n/comments" ;;
    *) die "pr: subcomando no soportado: $sub (find | create | auto-merge | comment)" ;;
  esac
}

cmd_label() {
  local sub=${1:-} name=${2:-} color="" desc=""; shift 2 || true
  while (($#)); do
    case "$1" in
      --repo) REPO=$2; shift 2 ;;
      --color) color=$2; shift 2 ;;
      --description) desc=$2; shift 2 ;;
      *) die "label: opción no soportada: $1" ;;
    esac
  done
  need_repo
  [[ "$sub" == "ensure" && -n "$name" && "$color" =~ ^[0-9A-Fa-f]{6}$ ]] || die "uso: label ensure NOMBRE --repo O/R --color RRGGBB [--description S]"
  jq -n --arg n "$name" --arg c "$color" --arg d "$desc" '{name: $n, color: $c, description: $d}' > "$TMPD/l.json"
  request POST "$API_URL/repos/$REPO/labels" "$TMPD/l.json"
  if [[ "$CODE" == "422" ]]; then   # ya existe: se actualiza color y descripción
    request PATCH "$API_URL/repos/$REPO/labels/$(uri "$name")" "$TMPD/l.json"
  fi
  ok || fail_http POST "$API_URL/repos/$REPO/labels"
}

case "${1:-}" in
  release) shift; cmd_release "$@" ;;
  pr) shift; cmd_pr "$@" ;;
  label) shift; cmd_label "$@" ;;
  "") die "uso: github-api.sh [opciones] RUTA | release … | pr … | label …" ;;
  *) cmd_api "$@" ;;
esac
