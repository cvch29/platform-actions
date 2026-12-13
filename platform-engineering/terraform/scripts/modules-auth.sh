# shellcheck shell=bash
if [[ -n "${MODULES_TOKEN:-}" ]]; then
  AUTH=$(printf 'x-access-token:%s' "$MODULES_TOKEN" | base64 -w0); echo "::add-mask::$AUTH"
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $AUTH"
  unset AUTH
fi
unset MODULES_TOKEN
