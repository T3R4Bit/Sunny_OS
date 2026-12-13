import type { Schemas } from "@sunny-os/api";
import { describe, expect, it } from "vitest";
import { clip, connection, layout, NARROW, onTailnet, TAB, through, WIDE } from "./diagram";

type Machine = Schemas["Machine"];
type Host = Schemas["NetworkHost"];

const device = (id: string, changes: Partial<Machine> = {}): Machine => ({
  id,
  name: id.toUpperCase(),
  kind: "server",
  addresses: [`${id}.lan`],
  note: "",
  logins: [],
  model: "",
  os: "",
  network: "",
  core: false,
  ...changes,
});
const cable = (to: string, speed: Schemas["MachineUplink"]["speed"] = "1G") => ({
  to,
  medium: "cable" as const,
  speed,
});
const host = (changes: Partial<Host>): Host => ({
  name: "x",
  address: "x",
  scope: "lan",
  services: [],
  ...changes,
});

const lab = [
  device("router", { kind: "router", uplink: cable("internet") }),
  device("switch", { kind: "switch", uplink: cable("router", "2.5G") }),
  device("nas", { uplink: cable("switch", "10G") }),
  device("laptop", { kind: "computer", uplink: { to: "switch", medium: "wifi", speed: "" } }),
  device("phone", { kind: "phone", addresses: ["100.101.0.4"] }),
];

describe("network diagram layout", () => {
  it("puts each device under what it connects to, and the internet above all", () => {
    const d = layout(lab, [], []);
    const at = Object.fromEntries(d.cards.map((c) => [c.id, c]));
    expect(d.cloud).not.toBeNull();
    expect(at.router!.y).toBeGreaterThan(d.cloud!.y + d.cloud!.h);
    expect(at.switch!.y).toBeGreaterThan(at.router!.y + at.router!.h);
    expect(at.nas!.y).toBe(at.laptop!.y);
    const middle = (c: { x: number; w: number }) => c.x + c.w / 2;
    expect(middle(at.switch!)).toBeCloseTo((middle(at.nas!) + middle(at.laptop!)) / 2, 0);
  });

  it("draws one wire per connection, ending on the tab of the device", () => {
    const d = layout(lab, [], []);
    expect(d.wires).toHaveLength(4);
    const nas = d.cards.find((c) => c.id === "nas")!;
    const wire = d.wires.find((w) => w.id.endsWith(">nas"))!;
    expect(wire.points.at(-1)).toEqual([nas.x + nas.tabW / 2, nas.y - TAB]);
    expect(wire.label).toBe("10G");
    expect(d.wires.find((w) => w.id.endsWith(">laptop"))!.label).toBe("Wi-Fi");
  });

  it("gathers devices with no connection, and hosts core calls that are not listed", () => {
    const hosts = [
      host({ name: "ha", address: "ha.lan", services: [svc("Home Assistant")] }),
      host({ name: "api.example.com", address: "api.example.com", scope: "internet" }),
      host({ name: "This machine", address: "", scope: "core", services: [] }),
    ];
    const d = layout(lab, hosts, []);
    const ha = d.cards.find((c) => c.title === "ha")!;
    const phone = d.cards.find((c) => c.id === "phone")!;
    expect(d.band).not.toBeNull();
    for (const card of [ha, phone]) expect(card.y).toBeGreaterThan(d.band!.y);
    expect(ha.kind).toBe("not listed");
    expect(phone.tailnet).toBe(true);
    expect(d.internet?.hosts.map((h) => h.name)).toEqual(["api.example.com"]);
    expect(d.cards.some((c) => c.title === "Sunny OS core")).toBe(false);
  });

  it("joins a device's status and the services core calls on it", () => {
    const hosts = [
      host({
        name: "NAS",
        address: "nas.lan",
        machine_id: "nas",
        online: false,
        services: [svc("Hermes", 9119)],
      }),
    ];
    const d = layout(lab, hosts, []);
    const nas = d.cards.find((c) => c.id === "nas")!;
    expect(nas.online).toBe(false);
    expect(nas.services).toEqual([{ name: "Hermes", port: 9119, tone: "ok" }]);
    expect(d.wires.find((w) => w.id.endsWith(">nas"))!.health).toBe("bad");
  });

  it("makes a card taller for each section and wide when much runs on it", () => {
    const plain = layout([device("a")], [], []).cards[0]!;
    const items = Array.from({ length: 8 }, (_, i) => ({
      kind: "app" as const,
      name: `app ${i}`,
      address: "",
      note: "",
    }));
    const busy = layout(
      [device("a", { hardware: [{ kind: "cpu", name: "Ryzen", note: "" }], items })],
      [],
      [],
    ).cards[0]!;
    expect(plain.w).toBe(NARROW);
    expect(busy.w).toBe(WIDE);
    expect(busy.columns).toBe(2);
    expect(busy.h).toBeGreaterThan(plain.h);
  });

  it("wraps many devices with nothing under them into rows, reached down a trunk", () => {
    const many = [
      device("switch", { kind: "switch", uplink: cable("internet") }),
      ...["a", "b", "c", "d", "e"].map((id) => device(id, { uplink: cable("switch") })),
    ];
    const d = layout(many, [], []);
    const at = Object.fromEntries(d.cards.map((c) => [c.id, c]));
    expect(at.a!.y).toBe(at.c!.y);
    expect(at.d!.y).toBeGreaterThan(at.a!.y + at.a!.h);
    expect(at.d!.x).toBe(at.a!.x);
    expect(d.wires.find((w) => w.id.endsWith(">a"))!.points).toHaveLength(4);
    expect(d.wires.find((w) => w.id.endsWith(">d"))!.points).toHaveLength(6);
    expect(d.width).toBeLessThan(4 * NARROW);
  });

  it("names the network a device sits on", () => {
    const networks = [{ id: "n-1", name: "LAN", subnet: "192.168.1.0/24", vlan: null, note: "" }];
    const d = layout([device("a", { network: "n-1" })], [], networks);
    expect(d.cards[0]!.network).toBe("LAN");
  });
});

describe("device wording", () => {
  it("says what a device connects to, and how", () => {
    expect(connection(lab[2]!, lab)).toBe("SWITCH by cable, 10G");
    expect(connection(lab[3]!, lab)).toBe("SWITCH over Wi-Fi");
    expect(connection(lab[0]!, lab)).toBe("the internet by cable, 1G");
    expect(connection(lab[4]!, lab)).toBe("");
  });

  it("finds what connects through a device, so it cannot connect to any of them", () => {
    expect([...through("switch", lab)].sort()).toEqual(["laptop", "nas", "switch"]);
  });

  it("cuts long text and spots tailnet addresses", () => {
    expect(clip("short", 200, 12)).toBe("short");
    expect(clip("a very long name for a device", 60, 12)).toMatch(/…$/);
    expect(onTailnet("100.64.0.7")).toBe(true);
    expect(onTailnet("nas.example.ts.net")).toBe(true);
    expect(onTailnet("100.128.0.1")).toBe(false);
    expect(onTailnet("192.168.1.10")).toBe(false);
  });
});

function svc(name: string, port: number | null = null): Host["services"][number] {
  return { id: name.toLowerCase(), name, status: "connected", port, fixture: false };
}
