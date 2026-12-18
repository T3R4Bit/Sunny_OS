# HTTPS on the tailnet

Core is never exposed publicly. It needs HTTPS because the web cookie is `Secure`.

## Option A: Tailscale Serve (recommended)

On the Docker host, with MagicDNS and HTTPS certificates enabled in the Tailscale admin console:

```sh
tailscale serve --bg --https=443 http://127.0.0.1:8787
tailscale serve status
```

Open `https://<host>.example.ts.net/`. In `deploy/.env` keep:

```sh
SUNNY_OS_BIND=127.0.0.1
# Loopback is for the container's own health check.
SUNNY_OS_ALLOWED_CIDRS=100.64.0.0/10,fd7a:115c:a1e0::/48,127.0.0.0/8,::1/128
SUNNY_OS_TRUSTED_PROXIES=172.16.0.0/12
```

Serve adds `X-Forwarded-For` with the tailnet address of the caller. Core believes that header only
from `SUNNY_OS_TRUSTED_PROXIES`, then checks the address against the allowlist.

Do not use `tailscale funnel` here: that publishes to the internet. The one exception is the
separate port for the Claude apps in [assistants.md](assistants.md).

On TrueNAS, Tailscale usually runs as an app in its own container. Serve must then target the
host's address, so set `SUNNY_OS_BIND` to the host's tailnet IP and use option B's settings.

## Option B: Nginx Proxy Manager

1. Get a certificate for the host name: `tailscale cert <host>.example.ts.net`, then add
   it as a custom certificate.
2. Add a proxy host that forwards to core's address and port 8787, with **Websockets Support** on.
3. Set `SUNNY_OS_TRUSTED_PROXIES` to the address Nginx Proxy Manager connects from, and nothing
   wider.
4. Make sure Nginx Proxy Manager itself listens only on the tailnet interface.

## Check

From a tailnet device `curl https://<host>.example.ts.net/api/health` returns
`{"ok":true}`. From a device off the tailnet it must not connect. If a tailnet device gets
`403 source address not allowed`, core is seeing the proxy's address: fix
`SUNNY_OS_TRUSTED_PROXIES`.

## First sign-in

```sh
docker compose -f deploy/docker-compose.yml exec core core set-password
docker compose -f deploy/docker-compose.yml exec core core pair --name iphone --preset phone
docker compose -f deploy/docker-compose.yml exec core core pair --name pi --preset kiosk
```

The password is asked for at the terminal. Each key is shown once.
