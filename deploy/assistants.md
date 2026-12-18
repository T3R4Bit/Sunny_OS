# Connect Sunny and Claude to the workspace

Core serves the workspace to assistants at `/mcp`, over the Model Context Protocol. An assistant can
find, read, write, move and trash pages, and work with events and to-dos. It cannot reach money,
mail, health, chats or settings. Everything it writes is kept as a version with its name, and what
it deletes goes to the trash.

The workspace does not need any of this. Notes, search and the calendar work the same with every
assistant gone.

## 1. Make a key for each one

In Settings, Sign-ins and keys: type a name such as `Sunny` or `Claude`, choose **Assistant**, and
Create key. The name is what you see beside its edits, so give each its own. The key is shown once.
Revoking it there stops it at once. Or at a terminal:

```sh
uv run core pair --name Claude --preset assistant
```

## 2. Sunny (Hermes)

Put the key in Hermes's environment as `SUNNY_OS_KEY`, then add this to its `config.yaml` and restart
Hermes:

```yaml
mcp_servers:
  sunny-os:
    url: http://nas.example.ts.net:8787/mcp
    headers:
      Authorization: "Bearer ${SUNNY_OS_KEY}"
```

Use an address that Hermes's own container can reach.

## 3. Claude on your computers

Over the tailnet, for Claude Code in a terminal and in the desktop app's Code tab:

```sh
claude mcp add --scope user --transport http sunny-os http://nas.example.ts.net:8787/mcp --header "Authorization: Bearer <key>"
```

## 4. Claude on the web and phone

These call from Anthropic's servers, not from your phone, so they need an address on the internet.
This is the one part of Sunny OS that may have one, and it is off until you turn it on.

Core then listens on a second port that has the workspace on it and nothing else: no page, no
sign-in, no other route. It answers only the addresses Anthropic publishes for its apps, and only
with a key.

1. Set `SUNNY_OS_MCP_PORT=8790` and publish that port from the container to this machine only
   (`127.0.0.1:8790:8790`). Set `SUNNY_OS_TRUSTED_PROXIES` as [https.md](https.md) describes:
   without it core cannot tell who is calling, and refuses everyone.
2. Open it with Tailscale Funnel. Claude connects on port 443:

   ```sh
   tailscale funnel --bg --https=443 http://127.0.0.1:8790
   tailscale funnel status
   ```

   **Check the status before going on.** Funnel opens a whole port, so nothing else may be served
   on 443. If Tailscale Serve already puts Sunny OS there, move that to another port first, for
   example `--https=8443`. The status must list port 8790 and nothing else as open to the internet.
3. From a network without Tailscale, `https://<host>.example.ts.net/` must answer 403 or 404, never a
   page.
4. On claude.ai: Settings, Connectors, Add custom connector. Address
   `https://<host>.example.ts.net/mcp`. Choose the option for a key or request header, with
   the name `Authorization` and the value `Bearer <key>`. Make this key its own, so you can revoke it
   alone. The phone app uses the same connector.

To close it: `tailscale funnel --https=443 off`, and set `SUNNY_OS_MCP_PORT=0`.

| Setting | Meaning |
| --- | --- |
| `SUNNY_OS_MCP_PORT` | The second port. 0, the default, is off |
| `SUNNY_OS_MCP_ALLOWED_CIDRS` | Who may call it. Default: the [outbound addresses Anthropic publishes](https://platform.claude.com/docs/en/api/ip-addresses), read on 2026-12-18. Every Claude user shares them, so the key is the protection |

## Not tried

A real Hermes, claude.ai and Funnel. The server is tested with the official MCP library's own
protocol handling and with stand-in addresses.
