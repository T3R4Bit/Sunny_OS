/** The homelab drawn as one picture: the internet, then each device under what it connects to. */
import type { Schemas } from "@sunny-os/api";
import { Empty } from "@sunny-os/ui";
import { useMemo } from "react";
import {
  clip,
  type Diagram,
  HEAD,
  ITEM_TAGS,
  LINE,
  layout,
  PAD,
  PARTS,
  type Placed,
  type Service,
  TAB,
  type Wire,
} from "./diagram";

type Machine = Schemas["Machine"];
type Host = Schemas["NetworkHost"];
type LocalNetwork = Schemas["LocalNetwork"];

/** Line width by negotiated speed: only cables are thick. */
const WIDTHS: Record<string, number> = {
  "": 1.5,
  "100M": 1.5,
  "1G": 2.5,
  "2.5G": 3.5,
  "5G": 4.5,
  "10G": 6,
  "25G": 7,
};
/** Text baseline within a line of ``LINE`` px. */
const BASE = 13;
/** The smallest the diagram is drawn before it scrolls instead. */
const SMALLEST = 0.75;

function Square({ x, y, tone }: { x: number; y: number; tone: Service["tone"] }) {
  return <rect className="net-dot" data-tone={tone} x={x} y={y - 8} width={8} height={8} rx={1} />;
}

function Cable({ wire }: { wire: Wire }) {
  const width = wire.medium === "cable" ? WIDTHS[wire.speed] : 1.5;
  return (
    <g className="net-wire" data-medium={wire.medium} data-health={wire.health}>
      <polyline
        points={wire.points.map((p) => p.join(",")).join(" ")}
        strokeWidth={width}
        fill="none"
      />
      {wire.label && (
        <text className="net-wire-label" x={wire.at[0]} y={wire.at[1]}>
          {wire.label}
        </text>
      )}
    </g>
  );
}

function Cloud({ cloud }: { cloud: NonNullable<Diagram["cloud"]> }) {
  return (
    <g className="net-cloud" transform={`translate(${cloud.x} ${cloud.y})`}>
      <path d="M34 66C14 66 6 52 14 42C8 28 24 17 38 23C44 7 70 2 84 12C97 1 128 5 132 23C150 19 165 33 157 45C167 56 157 68 140 66Z" />
      <text x={84} y={48}>
        Internet
      </text>
    </g>
  );
}

function Outside({ panel }: { panel: NonNullable<Diagram["internet"]> }) {
  const h = HEAD + LINE * panel.hosts.length + PAD;
  return (
    <g className="net-outside">
      <rect className="net-panel" x={panel.x} y={panel.y} width={panel.w} height={h} rx={4} />
      <text className="net-label" x={panel.x + PAD} y={panel.y + PAD + 8}>
        CORE CALLS ON THE INTERNET
      </text>
      {panel.hosts.map((host, i) => {
        const y = panel.y + HEAD + PAD + i * LINE + BASE - 4;
        const failing = host.services.some((s) => s.status === "failing");
        const names = host.services.map((s) => s.name).join(", ");
        return (
          <g key={host.address}>
            <title>{`${names}: ${host.address}`}</title>
            <Square x={panel.x + PAD} y={y} tone={failing ? "danger" : "ok"} />
            <text className="net-text" x={panel.x + PAD + 14} y={y}>
              {clip(names, 96, 12)}
            </text>
            <text className="net-mono net-faint" x={panel.x + PAD + 116} y={y}>
              {clip(host.address, panel.w - 2 * PAD - 116, 11, true)}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function Heading({ x, y, children }: { x: number; y: number; children: string }) {
  return (
    <text className="net-label" x={x} y={y + HEAD - 8}>
      {children}
    </text>
  );
}

function Card({ card }: { card: Placed }) {
  const { x, y, w, h, tabW } = card;
  const inner = w - 2 * PAD;
  const left = x + PAD;
  const right = x + w - PAD;
  let top = y + PAD;
  const next = (lines = 1) => {
    const at = top + BASE;
    top += LINE * lines;
    return at;
  };
  const status =
    card.online == null ? null : card.online ? { text: "online", tone: "ok" as const } : null;
  const offline = card.online === false;

  const firstLine = next();
  const addressLine = next();
  const lines = card.lines.map((text) => ({ text, at: next() }));
  let parts: { at: number; rows: number[] } | null = null;
  if (card.parts.length) {
    const at = top;
    top += HEAD;
    parts = { at, rows: card.parts.map(() => next()) };
  }
  let items: { at: number; rows: number[] } | null = null;
  if (card.items.length) {
    const at = top;
    top += HEAD;
    const rows = Array.from({ length: Math.ceil(card.items.length / card.columns) }, () => next());
    items = { at, rows };
  }
  let services: { at: number; rows: number[] } | null = null;
  if (card.services.length) {
    const at = top;
    top += HEAD;
    services = { at, rows: card.services.map(() => next()) };
  }
  const column = inner / card.columns;
  const kindText = card.kind ? ` · ${card.kind}` : "";
  const title = clip(card.title, tabW - 2 * PAD - kindText.length * 6.7, 12);

  return (
    <g
      className="net-card"
      data-card={card.title}
      data-health={offline ? "bad" : card.online ? "good" : "unknown"}
      data-core={card.core || undefined}
    >
      <title>
        {[card.title, card.model, card.address, ...card.lines].filter(Boolean).join("\n")}
      </title>
      <rect className="net-body" x={x} y={y} width={w} height={h} rx={4} />
      <path
        className="net-tab"
        d={`M${x} ${y}V${y - TAB + 4}Q${x} ${y - TAB} ${x + 4} ${y - TAB}H${x + tabW - 4}Q${x + tabW} ${y - TAB} ${x + tabW} ${y - TAB + 4}V${y}`}
      />
      <line className="net-seam" x1={x + 1} y1={y} x2={x + tabW - 1} y2={y} />
      <text className="net-title" x={left} y={y - TAB + 16}>
        {title}
        <tspan className="net-faint">{kindText}</tspan>
      </text>

      {status && (
        <>
          <Square x={right - 56} y={firstLine} tone={status.tone} />
          <text className="net-small" x={right - 44} y={firstLine}>
            {status.text}
          </text>
        </>
      )}
      {offline && (
        <>
          <Square x={right - 58} y={firstLine} tone="danger" />
          <text className="net-small net-danger" x={right - 46} y={firstLine}>
            offline
          </text>
        </>
      )}
      <text className={card.model ? "net-strong" : "net-text net-faint"} x={left} y={firstLine}>
        {clip(
          card.model || (card.machine ? "Model not listed" : "Core calls it"),
          inner - (status || offline ? 68 : 0),
          14,
        )}
      </text>
      <text className="net-mono net-dim" x={left} y={addressLine}>
        {clip(card.address, inner - (card.network ? 70 : 0), 11, true)}
      </text>
      {card.network && (
        <text className="net-mono net-faint" x={right} y={addressLine} textAnchor="end">
          {clip(card.network, 64, 11, true)}
        </text>
      )}
      {lines.map((line) => (
        <text key={line.text} className="net-text net-dim" x={left} y={line.at}>
          {clip(line.text, inner, 12)}
        </text>
      ))}

      {(card.tailnet || card.core) && (
        <text className="net-mono net-faint" x={right} y={y - 8} textAnchor="end">
          {card.tailnet && "tailnet"}
          {card.tailnet && card.core && " · "}
          {card.core && <tspan className="net-brand">Sunny OS</tspan>}
        </text>
      )}

      {parts && (
        <>
          <Heading x={left} y={parts.at}>
            HARDWARE
          </Heading>
          {card.parts.map((part, i) => (
            <g key={`${part.kind}:${part.name}:${i}`}>
              <text className="net-label" x={left} y={parts!.rows[i]}>
                {PARTS[part.kind].toUpperCase()}
              </text>
              <text className="net-text" x={left + 64} y={parts!.rows[i]}>
                {clip(part.name, inner - 64, 12)}
                {part.note && (
                  <tspan className="net-faint">
                    {clip(` · ${part.note}`, Math.max(0, inner - 64 - part.name.length * 6.7), 12)}
                  </tspan>
                )}
              </text>
            </g>
          ))}
        </>
      )}

      {items && (
        <>
          <Heading x={left} y={items.at}>
            RUNS AND KEEPS
          </Heading>
          {card.items.map((item, i) => {
            const row = Math.floor(i / card.columns);
            const cx = left + (i % card.columns) * column;
            const at = items!.rows[row]!;
            const room = column - 44 - (card.columns === 2 ? 12 : 0);
            const address = item.address ? clip(item.address, room / 2, 11, true) : "";
            return (
              <g key={`${item.kind}:${item.name}:${i}`}>
                <text className="net-label" x={cx} y={at}>
                  {ITEM_TAGS[item.kind]}
                </text>
                <text className="net-text" x={cx + 44} y={at}>
                  {clip(item.name, room - address.length * 6.8 - 8, 12)}
                </text>
                {address && (
                  <text
                    className="net-mono net-faint"
                    x={cx + column - (card.columns === 2 ? 12 : 0)}
                    y={at}
                    textAnchor="end"
                  >
                    {address}
                  </text>
                )}
              </g>
            );
          })}
        </>
      )}

      {services && (
        <>
          <Heading x={left} y={services.at}>
            CORE CALLS
          </Heading>
          {card.services.map((service, i) => (
            <g key={`${service.name}:${service.port}`}>
              <Square x={left} y={services!.rows[i]!} tone={service.tone} />
              <text className="net-text" x={left + 14} y={services!.rows[i]}>
                {clip(service.name, inner - 70, 12)}
                {service.port != null && (
                  <tspan className="net-mono net-faint"> :{service.port}</tspan>
                )}
              </text>
            </g>
          ))}
        </>
      )}
    </g>
  );
}

function summary(machines: Machine[], diagram: Diagram): string {
  const offline = diagram.cards.filter((c) => c.online === false).map((c) => c.title);
  const parts = [`${machines.length} devices`];
  if (diagram.cloud) parts.push("the internet");
  const said = `Network diagram of ${parts.join(" and ")}`;
  return offline.length ? `${said}. Offline: ${offline.join(", ")}` : said;
}

export default function NetworkDiagram({
  machines,
  networks,
  hosts,
}: {
  machines: Machine[];
  networks: LocalNetwork[];
  hosts: Host[];
}) {
  const diagram = useMemo(() => layout(machines, hosts, networks), [machines, hosts, networks]);
  if (!diagram.cards.length && !diagram.cloud) {
    return <Empty>No devices listed and nothing core calls. Add devices below.</Empty>;
  }
  return (
    <div className="stack">
      <div className="net-scroll">
        <svg
          className="net-diagram"
          width={diagram.width}
          height={diagram.height}
          // Shrinks to fit the panel, but not past where text gets too small; then it scrolls.
          style={{ minWidth: Math.round(diagram.width * SMALLEST) }}
          viewBox={`0 0 ${diagram.width} ${diagram.height}`}
          role="img"
          aria-label={summary(machines, diagram)}
        >
          {diagram.band && (
            <g className="net-band">
              <rect
                x={diagram.band.x}
                y={diagram.band.y}
                width={diagram.band.w}
                height={diagram.band.h}
                rx={6}
              />
              <text className="net-label" x={diagram.band.x + PAD} y={diagram.band.y + 18}>
                {diagram.band.label.toUpperCase()}
              </text>
            </g>
          )}
          {diagram.cloud && <Cloud cloud={diagram.cloud} />}
          {diagram.internet && <Outside panel={diagram.internet} />}
          {diagram.wires.map((wire) => (
            <Cable key={wire.id} wire={wire} />
          ))}
          {diagram.cards.map((card) => (
            <Card key={card.id} card={card} />
          ))}
        </svg>
      </div>
      <Key machines={machines} networks={networks} />
    </div>
  );
}

function Sample({ medium, width }: { medium: Wire["medium"]; width: number }) {
  return (
    <svg className="net-sample" width={36} height={12} aria-hidden="true">
      <g className="net-wire" data-medium={medium}>
        <line x1={2} y1={6} x2={34} y2={6} strokeWidth={width} />
      </g>
    </svg>
  );
}

/** What the lines mean, and the networks devices sit on. */
function Key({ machines, networks }: { machines: Machine[]; networks: LocalNetwork[] }) {
  return (
    <div className="split">
      <section className="stack tight" aria-label="Key">
        <h3 className="label">Key</h3>
        <ul className="net-key">
          <li>
            <Sample medium="cable" width={WIDTHS["10G"]!} />
            <Sample medium="cable" width={WIDTHS["2.5G"]!} />
            <Sample medium="cable" width={WIDTHS["1G"]!} />
            Cable, thicker when faster: 10G, 2.5G, 1G
          </li>
          <li>
            <Sample medium="wifi" width={1.5} /> Wi-Fi
          </li>
          <li>
            <Sample medium="vpn" width={1.5} /> VPN
          </li>
          <li>
            <span className="status status-danger">offline</span> from its last metrics report
          </li>
        </ul>
      </section>
      <section className="stack tight" aria-label="Networks">
        <h3 className="label">Networks</h3>
        {networks.length === 0 ? (
          <p className="caption">No networks listed. Add them with Networks below.</p>
        ) : (
          <table className="net-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>VLAN</th>
                <th>Subnet</th>
                <th>Devices</th>
              </tr>
            </thead>
            <tbody>
              {networks.map((network) => (
                <tr key={network.id} title={network.note || undefined}>
                  <td>{network.name}</td>
                  <td className="mono">{network.vlan ?? "untagged"}</td>
                  <td className="mono">{network.subnet || "not listed"}</td>
                  <td className="mono">
                    {machines.filter((m) => m.network === network.id).length}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
