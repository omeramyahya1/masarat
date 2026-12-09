#!/usr/bin/env bash
# Checks that each of AMD's hosts negotiates the hybrid post-quantum key exchange (X25519MLKEM768)
# with a client that offers it, and still serves a client that only has X25519. Fails (exit 1) if
# any host doesn't. Needs an OpenSSL 3.5+ client on the machine that runs it.
#
#   deploy/proxy/check-pqc.sh                       # the production hosts
#   deploy/proxy/check-pqc.sh localhost:8443        # one host:port (a test proxy)
#   CONNECT=10.10.0.5:443 deploy/proxy/check-pqc.sh # the names, through one address (before DNS)
set -euo pipefail

HOSTS=("$@")
if [ ${#HOSTS[@]} -eq 0 ]; then
  HOSTS=(amd.gov.sd owner.amd.gov.sd govt.amd.gov.sd ops.amd.gov.sd api.amd.gov.sd)
fi

version=$(openssl version | awk '{print $2}')
major=${version%%.*}
minor=$(echo "$version" | cut -d. -f2)
if [ "$major" -lt 3 ] || { [ "$major" -eq 3 ] && [ "$minor" -lt 5 ]; }; then
  echo "This OpenSSL is $version: X25519MLKEM768 needs 3.5 or later on the checking machine." >&2
  exit 2
fi

# The group a TLS 1.3 handshake settled on, offering only the given groups
negotiated() {
  local target=$1 groups=$2 name=${1%%:*} connect
  connect=${CONNECT:-$target}
  [[ $connect == *:* ]] || connect="$connect:443"
  openssl s_client -connect "$connect" -servername "$name" -tls1_3 -groups "$groups" \
    </dev/null 2>/dev/null |
    sed -n 's/^\(Negotiated TLS1.3 group\|Server Temp Key\|Peer Temp Key\): *\([A-Za-z0-9]*\).*/\2/p' |
    head -1 || true  # a failed handshake is reported per host, not the end of the run
}

failed=0
for host in "${HOSTS[@]}"; do
  hybrid=$(negotiated "$host" X25519MLKEM768:X25519)
  classic=$(negotiated "$host" X25519)
  if [ "$hybrid" = "X25519MLKEM768" ]; then
    printf '%-24s hybrid: ok (%s)' "$host" "$hybrid"
  else
    printf '%-24s hybrid: FAILED (got "%s")' "$host" "${hybrid:-no handshake}"
    failed=1
  fi
  if [ "$classic" = "X25519" ]; then
    printf ', X25519 fallback: ok\n'
  else
    printf ', X25519 fallback: FAILED (got "%s")\n' "${classic:-no handshake}"
    failed=1
  fi
done

if [ $failed -ne 0 ]; then
  echo "Some hosts don't offer the hybrid key exchange: check nginx's OpenSSL (nginx -V) and ssl_ecdh_curve." >&2
fi
exit $failed
