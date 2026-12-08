import { unwrap, type WidgetData } from "@sunny-os/api";
import { Button, Empty, Panel, Skeleton } from "@sunny-os/ui";
import { useState } from "react";
import { api, report, useApp } from "../lib/core";

type Item = WidgetData["shopping"]["items"][number];

const send = (request: Parameters<typeof unwrap>[0]) => unwrap(request).catch(report);

export default function Shopping() {
  const data = useApp((s) => s.widgets.shopping?.data) as WidgetData["shopping"] | null | undefined;
  const writable = useApp((s) => s.session?.scopes?.includes("chat") ?? false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>Shopping</h1>
        {data && <span className="mono faint">{data.items.length} to get</span>}
      </header>
      {writable && (
        <Panel title="Add items">
          <form
            className="row wrap grow"
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true);
              try {
                await unwrap(api.POST("/api/shopping", { body: { text } }));
                setText("");
              } catch (error) {
                report(error);
              } finally {
                setBusy(false);
              }
            }}
          >
            <input
              type="text"
              className="grow"
              aria-label="Items"
              placeholder="Milk, eggs, bread"
              maxLength={500}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <Button type="submit" tone="action" disabled={busy || !text.trim()}>
              Add
            </Button>
          </form>
        </Panel>
      )}
      <Panel title="To get">
        {!data ? (
          <Skeleton lines={4} />
        ) : data.items.length ? (
          <ul className="list loose">
            {data.items.map((item) => (
              <Row key={item.id} item={item} writable={writable} />
            ))}
          </ul>
        ) : (
          <Empty>The list is empty.</Empty>
        )}
      </Panel>
      {data && data.got.length > 0 && (
        <Panel title="Got">
          <ul className="list loose">
            {data.got.map((item) => (
              <Row key={item.id} item={item} writable={writable} />
            ))}
          </ul>
          {writable && (
            <Button onClick={() => void send(api.POST("/api/shopping/clear"))}>Clear got</Button>
          )}
        </Panel>
      )}
    </div>
  );
}

function Row({ item, writable }: { item: Item; writable: boolean }) {
  const params = { path: { item_id: item.id } };
  return (
    <li className="todo">
      <label className="check grow">
        <input
          type="checkbox"
          checked={item.done}
          disabled={!writable}
          onChange={() => void send(api.POST("/api/shopping/{item_id}/toggle", { params }))}
        />
        <span className={item.done ? "done" : ""}>{item.name}</span>
      </label>
      {writable && (
        <Button
          aria-label={`Remove ${item.name}`}
          onClick={() => void send(api.DELETE("/api/shopping/{item_id}", { params }))}
        >
          Remove
        </Button>
      )}
    </li>
  );
}
