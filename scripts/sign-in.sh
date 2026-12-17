# Sourced by the test scripts, from scripts/ and with $api set: signs in with the password in .env, then every curl of the script sends the
# session cookie. The password goes as a form field, so any character in it arrives as written.
session=$(pw=$(. ../.env; printf %s "${SCRINIARIUS_PASSWORD:-}")
  command curl -sSf -o /dev/null -D - --data-urlencode "password=$pw" "$api/auth/login" |
  sed -n 's/^[Ss]et-[Cc]ookie: \(scriniarius_session=[^;]*\).*/\1/p') || :
[ -n "$session" ] || { echo "could not sign in at $api/auth/login with SCRINIARIUS_PASSWORD from .env" >&2; exit 1; }
curl() { command curl -b "$session" "$@"; }
