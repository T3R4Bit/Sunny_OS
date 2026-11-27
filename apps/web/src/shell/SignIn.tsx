import { unwrap } from "@parhelion/api";
import { Button } from "@parhelion/ui";
import { useState } from "react";
import { api, boot } from "../lib/core";
import { isDesktop, saveDesktopCredentials } from "../lib/platform";

export default function SignIn({ kiosk }: { kiosk: boolean }) {
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <main className="signin">
      <form
        className="panel stack"
        onSubmit={async (event) => {
          event.preventDefault();
          setError(null);
          try {
            if (isDesktop) await saveDesktopCredentials(url.trim(), token.trim());
            else await unwrap(api.POST("/api/auth/login", { body: { token: token.trim() } }));
            setToken("");
            await boot(kiosk);
          } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason));
          }
        }}
      >
        <h1>Parhelion</h1>
        {isDesktop && (
          <label className="stack">
            Core address
            <input
              type="text"
              placeholder="https://core.your-tailnet.ts.net"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
        )}
        <label className="stack">
          Device token
          <input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
        {error && <p className="tone-alert tinted">{error}</p>}
        <Button type="submit" tone="action" disabled={!token.trim() || (isDesktop && !url.trim())}>
          Sign in
        </Button>
        <p className="mono faint">Create a token with: uv run core pair --name … --preset …</p>
      </form>
    </main>
  );
}
