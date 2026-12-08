import { unwrap } from "@sunny-os/api";
import { Button } from "@sunny-os/ui";
import { useState } from "react";
import { api, boot } from "../lib/core";
import { isDesktop, signInDesktop } from "../lib/platform";

/** A person signs in with the password. The Pi screen, which cannot type one, uses its key. */
export default function SignIn({ kiosk }: { kiosk: boolean }) {
  const [url, setUrl] = useState("");
  const [username, setUsername] = useState("");
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready =
    secret.trim() &&
    (kiosk || username.trim()) &&
    (!isDesktop || url.trim()) &&
    (!needsCode || code.trim());
  return (
    <main className="signin">
      <form
        className="panel stack"
        onSubmit={async (event) => {
          event.preventDefault();
          setError(null);
          setBusy(true);
          try {
            if (kiosk) await unwrap(api.POST("/api/auth/key", { body: { key: secret.trim() } }));
            else if (isDesktop)
              await signInDesktop(url.trim(), username.trim(), secret, code.trim());
            else {
              const body = {
                username: username.trim(),
                password: secret,
                client: "web" as const,
                code: code.trim() || null,
              };
              await unwrap(api.POST("/api/auth/login", { body }));
            }
            setSecret("");
            setCode("");
            setNeedsCode(false);
            await boot(kiosk);
          } catch (reason) {
            const message = reason instanceof Error ? reason.message : String(reason);
            // Core asks for the code only after the password was right.
            if (message === "code required") setNeedsCode(true);
            else setError(message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h1 className="brand">
          <img src="/logo-mark.svg" alt="" width="56" height="42" />
          <img src="/logo-word.svg" alt="Sunny OS" width="119" height="28" />
        </h1>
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
        {!kiosk && (
          <label className="stack">
            Username
            <input
              type="text"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
        )}
        <label className="stack">
          {kiosk ? "Pi screen key" : "Password"}
          <input
            type="password"
            name={kiosk ? "key" : "password"}
            autoComplete={kiosk ? "off" : "current-password"}
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
        </label>
        {needsCode && (
          <label className="stack">
            Code from your authenticator app
            <input
              type="text"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        )}
        {error && <p className="tone-alert tinted">{error}</p>}
        <Button type="submit" tone="action" disabled={busy || !ready}>
          Sign in
        </Button>
        <p className="mono faint">
          {kiosk
            ? "Make a key with: uv run core pair --name pi --preset kiosk"
            : "First time? On the computer running Sunny: uv run core set-password"}
        </p>
      </form>
    </main>
  );
}
