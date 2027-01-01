exists() {
  local code
  code=$(curl -s -o /dev/null -w '%{http_code}' -K "$CFG" -I "$1")
  case "$code" in
    200) return 0 ;;
    404) return 1 ;;
    401|403) echo "::error::El registro rechazó las credenciales ($code) en $1" >&2; exit 1 ;;
    *) echo "::error::Respuesta inesperada del registro ($code) en $1" >&2; exit 1 ;;
  esac
}
