#!/usr/bin/env bash
set -e
HERE=$(cd "$(dirname "$0")" && { pwd -W 2>/dev/null || pwd; })
mkdir -p "${1:-.}" && cd "${1:-.}"
N=chat-android-test
D=10-0-2-2.sslip.io
S=$D:9443
AUTH_IMAGE=${AUTH_IMAGE:-ghcr.io/synergytech0/synergysuite-auth:latest}
CHAT_IMAGE=${CHAT_IMAGE:-ghcr.io/synergytech0/synergysuite-chat:latest}
DRIVE_IMAGE=${DRIVE_IMAGE:-ghcr.io/synergytech0/synergysuite-drive:latest}
PROXY_IMAGE=${PROXY_IMAGE:-quay.io/oauth2-proxy/oauth2-proxy:v7.15.6}
[ -f .env ] || { umask 077; for k in PG PX OC CK EK BE PW; do echo "$k=$(openssl rand -hex 16)"; done > .env; }
. ./.env
docker network create $N >/dev/null 2>&1 || true
cat > Caddyfile <<C
{
	local_certs
	http_port 19080
	https_port 9443
}
(signed_in) {
	request_header -X-Forwarded-Email
	request_header -X-Forwarded-User
	request_header -X-Forwarded-Preferred-Username
	request_header -X-Dev-User
	forward_auth $N-proxy:4180 {
		uri /oauth2/auth
		copy_headers X-Auth-Request-Email X-Auth-Request-User X-Auth-Request-Preferred-Username
		@signed_out status 401
		handle_response @signed_out {
			redir * https://sso.$S/oauth2/start?rd={scheme}://{hostport}{uri}
		}
	}
}
https://auth.$S {
	reverse_proxy $N-auth:3500 {
		header_down Content-Security-Policy "https://\*\.$D" "https://*.$S"
	}
}
https://sso.$S {
	reverse_proxy $N-proxy:4180
}
https://chat.$S {
	import signed_in
	reverse_proxy $N-app:3080 {
		header_up X-Proxy-Auth-Secret $PX
	}
}
https://drive.$S {
	import signed_in
	reverse_proxy $N-drive:3180 {
		header_up X-Proxy-Auth-Secret $PX
	}
}
C
r() { docker rm -f $N-$1 >/dev/null 2>&1 || true; n=$1; shift; docker run -d --name $N-$n --network $N --restart no "$@" >/dev/null; }
r pg -e POSTGRES_PASSWORD=$PG postgres:16-alpine
for i in $(seq 30); do docker exec $N-pg pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1 && break; sleep 1; done
docker exec $N-pg createdb -U postgres auth; docker exec $N-pg createdb -U postgres chat; docker exec $N-pg createdb -U postgres drive
r auth -e NODE_ENV=production -e DATABASE_URL=postgres://postgres:$PG@$N-pg:5432/auth -e ISSUER_URL=https://auth.$S -e SA_RP_ID=auth.$D -e SA_ENCRYPTION_KEY=$EK$BE -e SUITE_DOMAIN=$S -e PROXY_SHARED_SECRET=$PX $AUTH_IMAGE
r drive -e NODE_ENV=production -e DATABASE_URL=postgres://postgres:$PG@$N-pg:5432/drive -e DRIVE_DIR=/data/drive -e PROXY_SHARED_SECRET=$PX -e SUITE_DOMAIN=$S $DRIVE_IMAGE
r app -e NODE_ENV=production -e DATABASE_URL=postgres://postgres:$PG@$N-pg:5432/chat -e DRIVE_INTERNAL_URL=http://$N-drive:3180 -e PROXY_SHARED_SECRET=$PX -e SUITE_DOMAIN=$S $CHAT_IMAGE
docker run --rm --network $N -e DATABASE_URL=postgres://postgres:$PG@$N-pg:5432/auth -e AUTH_INTERNAL_URL=http://$N-auth:3500 -e SUITE_DOMAIN=$D -e SEED_ADMIN_EMAIL=owner@example.com -e SEED_ADMIN_PASSWORD=$PW -e OIDC_CLIENT_ID=gateway -e OIDC_CLIENT_SECRET=$OC -e GATEWAY_REDIRECT_URI=https://sso.$S/oauth2/callback $AUTH_IMAGE node scripts/bootstrap.mjs
r proxy -e OAUTH2_PROXY_PROVIDER=oidc -e OAUTH2_PROXY_OIDC_ISSUER_URL=https://auth.$S -e OAUTH2_PROXY_SKIP_OIDC_DISCOVERY=true -e OAUTH2_PROXY_LOGIN_URL=https://auth.$S/api/oidc/authorize -e OAUTH2_PROXY_REDEEM_URL=http://$N-auth:3500/api/oidc/token -e OAUTH2_PROXY_OIDC_JWKS_URL=http://$N-auth:3500/api/oidc/jwks -e "OAUTH2_PROXY_SCOPE=openid email profile" -e OAUTH2_PROXY_CLIENT_ID=gateway -e OAUTH2_PROXY_CLIENT_SECRET=$OC -e OAUTH2_PROXY_COOKIE_SECRET=$CK -e OAUTH2_PROXY_COOKIE_DOMAINS=.$D -e OAUTH2_PROXY_WHITELIST_DOMAINS=.$D:9443 -e OAUTH2_PROXY_REDIRECT_URL=https://sso.$S/oauth2/callback -e "OAUTH2_PROXY_EMAIL_DOMAINS=*" -e OAUTH2_PROXY_HTTP_ADDRESS=0.0.0.0:4180 -e OAUTH2_PROXY_REVERSE_PROXY=true -e OAUTH2_PROXY_SET_XAUTHREQUEST=true -e OAUTH2_PROXY_SKIP_PROVIDER_BUTTON=true -e OAUTH2_PROXY_COOKIE_SECURE=true -e OAUTH2_PROXY_COOKIE_REFRESH=1h -e OAUTH2_PROXY_COOKIE_EXPIRE=168h -e OAUTH2_PROXY_UPSTREAMS=static://202 $PROXY_IMAGE
r caddy -v $N-ca:/data -p 127.0.0.1:${PORT:-19443}:9443 -v "$(pwd -W 2>/dev/null || pwd)/Caddyfile":/etc/caddy/Caddyfile:ro caddy:2
sleep 6
docker cp $N-caddy:/data/caddy/pki/authorities/local/root.crt ./root.crt
docker ps --format '{{.Names}} {{.Status}}' | grep $N
docker cp "$HERE/seed.mjs" $N-app:/tmp/seed.mjs
[ -z "$PHOTO" ] || docker cp "$PHOTO" $N-app:/tmp/photo.png
docker exec -e PX=$PX $N-app node /tmp/seed.mjs ${PHOTO:+/tmp/photo.png}
curl -s --cacert root.crt --resolve chat.$D:${PORT:-19443}:127.0.0.1 -o /dev/null -w '%{http_code} %{redirect_url}\n' https://chat.$D:${PORT:-19443}/api/me || true
