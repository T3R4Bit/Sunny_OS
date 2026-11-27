import type { ClientMessage, ServerMessage } from "./types";

/** The part of WebSocket that is used, so the desktop shell can stand in for it. */
export interface SocketLike {
  onopen: (() => void) | null;
  onmessage: ((event: { data: string }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  send(data: string): void;
  close(): void;
}

export type LinkStatus = "connecting" | "open" | "closed" | "unauthorized";

export interface CoreSocketOptions {
  open: () => SocketLike;
  onMessage: (message: ServerMessage) => void;
  onStatus: (status: LinkStatus) => void;
  pingMs?: number;
}

const MAX_BACKOFF = 15_000;
export const UNAUTHORIZED = 4401;

/** The one connection to core: reconnects with backoff and re-subscribes watched chats. */
export class CoreSocket {
  private socket: SocketLike | null = null;
  private ready = false;
  private stopped = false;
  private delay = 500;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private ping: ReturnType<typeof setInterval> | undefined;
  private watched = new Set<string>();

  constructor(private readonly options: CoreSocketOptions) {}

  start(): void {
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.ping);
    this.socket?.close();
    this.socket = null;
    this.ready = false;
  }

  watch(sessionId: string): void {
    this.watched.add(sessionId);
    this.send({ type: "watch_chat", session_id: sessionId });
  }

  unwatch(sessionId: string): void {
    this.watched.delete(sessionId);
    this.send({ type: "unwatch_chat", session_id: sessionId });
  }

  activity(kind: "app" | "chat" | "touch"): void {
    this.send({ type: "activity", kind });
  }

  private send(message: ClientMessage): void {
    if (this.ready) this.socket?.send(JSON.stringify(message));
  }

  private connect(): void {
    this.options.onStatus("connecting");
    const socket = this.options.open();
    this.socket = socket;
    socket.onopen = () => {
      this.ready = true;
      this.delay = 500;
      this.options.onStatus("open");
      for (const id of this.watched) this.send({ type: "watch_chat", session_id: id });
      clearInterval(this.ping);
      this.ping = setInterval(() => this.send({ type: "ping" }), this.options.pingMs ?? 20_000);
    };
    socket.onmessage = (event) => {
      this.options.onMessage(JSON.parse(event.data) as ServerMessage);
    };
    socket.onclose = (event) => {
      this.ready = false;
      clearInterval(this.ping);
      if (this.stopped || this.socket !== socket) return;
      if (event.code === UNAUTHORIZED) {
        this.options.onStatus("unauthorized");
        return;
      }
      this.options.onStatus("closed");
      this.timer = setTimeout(() => this.connect(), this.delay);
      this.delay = Math.min(this.delay * 2, MAX_BACKOFF);
    };
  }
}
