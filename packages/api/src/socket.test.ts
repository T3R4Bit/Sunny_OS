import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CoreSocket, type LinkStatus, type SocketLike } from "./socket";

class Fake implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  sent: string[] = [];
  send(data: string) {
    this.sent.push(data);
  }
  close() {}
}

describe("CoreSocket", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function make() {
    const sockets: Fake[] = [];
    const statuses: LinkStatus[] = [];
    const link = new CoreSocket({
      open: () => {
        const socket = new Fake();
        sockets.push(socket);
        return socket;
      },
      onMessage: () => {},
      onStatus: (status) => statuses.push(status),
    });
    link.start();
    return { link, sockets, statuses };
  }

  it("reconnects and re-watches chats", () => {
    const { link, sockets } = make();
    sockets[0]!.onopen!();
    link.watch("c-1");
    sockets[0]!.onclose!({ code: 1006 });
    vi.advanceTimersByTime(600);
    expect(sockets).toHaveLength(2);
    sockets[1]!.onopen!();
    expect(sockets[1]!.sent.join()).toContain('"session_id":"c-1"');
    link.stop();
  });

  it("stops retrying when the token is refused", () => {
    const { sockets, statuses } = make();
    sockets[0]!.onclose!({ code: 4401 });
    vi.advanceTimersByTime(60_000);
    expect(sockets).toHaveLength(1);
    expect(statuses.at(-1)).toBe("unauthorized");
  });
});
