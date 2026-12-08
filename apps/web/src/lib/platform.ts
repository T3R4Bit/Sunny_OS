/**
 * The web and Pi builds talk to core directly with a cookie. Inside the desktop shell the Rust side
 * holds the token and the connection, and the webview only passes messages through it.
 */
import type { SocketLike } from "@sunny-os/api";

export const isDesktop = "__TAURI_INTERNALS__" in window;

const tauri = () => import("@tauri-apps/api/core");

export async function desktopCredentials(): Promise<{ configured: boolean; url: string }> {
  const { invoke } = await tauri();
  return invoke("credentials_status");
}

/** The Rust side sends the password and keeps what core returns; the webview never sees it. */
export async function signInDesktop(
  url: string,
  username: string,
  password: string,
  code: string,
): Promise<void> {
  const { invoke } = await tauri();
  await invoke("sign_in", { url, username, password, code: code || null });
}

export async function desktopUpdate(): Promise<{ current: string; available: string | null }> {
  const { invoke } = await tauri();
  return invoke("update_check");
}

/** Closes the app: the installer opens it again when it is done. */
export async function installDesktopUpdate(): Promise<void> {
  const { invoke } = await tauri();
  await invoke("update_install");
}

export async function clearDesktopCredentials(): Promise<void> {
  const { invoke } = await tauri();
  await invoke("clear_credentials");
}

async function desktopFetch(request: Request): Promise<Response> {
  const { invoke } = await tauri();
  const url = new URL(request.url);
  const body = await request.text();
  const reply = await invoke<{ status: number; body: string }>("core_request", {
    method: request.method,
    path: url.pathname + url.search,
    body: body || null,
  });
  return new Response(reply.status === 204 ? null : reply.body, {
    status: reply.status,
    headers: { "content-type": "application/json" },
  });
}

class DesktopSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  private unlisten: (() => void)[] = [];
  private closed = false;

  constructor() {
    void this.open();
  }

  private async open() {
    const [{ invoke }, { listen }] = await Promise.all([tauri(), import("@tauri-apps/api/event")]);
    this.unlisten = await Promise.all([
      listen<string>("core://message", (e) => this.onmessage?.({ data: e.payload })),
      listen<{ open: boolean; code: number }>("core://status", (e) => {
        if (e.payload.open) this.onopen?.();
        else this.end(e.payload.code);
      }),
    ]);
    if (this.closed) return this.release();
    await invoke("core_socket_open").catch(() => this.end(1006));
  }

  private release() {
    for (const stop of this.unlisten) stop();
    this.unlisten = [];
  }

  private end(code: number) {
    if (this.closed) return;
    this.closed = true;
    this.release();
    this.onclose?.({ code });
  }

  send(data: string) {
    void tauri().then(({ invoke }) => invoke("core_socket_send", { text: data }));
  }

  close() {
    this.closed = true;
    this.release();
    void tauri().then(({ invoke }) => invoke("core_socket_close"));
  }
}

export const transport = {
  fetcher: isDesktop ? (desktopFetch as typeof fetch) : undefined,
  openSocket(): SocketLike {
    if (isDesktop) return new DesktopSocket();
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    return new WebSocket(`${scheme}://${location.host}/api/ws`) as unknown as SocketLike;
  },
};

export async function openExternal(url: string): Promise<void> {
  if (isDesktop) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } else window.open(url, "_blank", "noopener,noreferrer");
}
