import { unwrap, type WidgetData } from "@sunny-os/api";
import { Button, Empty, ErrorState, Keys, Panel, Skeleton } from "@sunny-os/ui";
import { useRef, useState } from "react";
import { ShoppingRow } from "../components/ShoppingRow";
import { api, report, useApp } from "../lib/core";
import { useHotkeys } from "../lib/hotkeys";

const send = (request: Parameters<typeof unwrap>[0]) => unwrap(request).catch(report);

export default function Shopping() {
  const source = useApp((s) => s.widgets.shopping);
  const data = source?.data as WidgetData["shopping"] | null | undefined;
  const writable = useApp((s) => s.session?.scopes?.includes("chat") ?? false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useHotkeys({ n: () => field.current?.focus() }, writable);
  return (
    <div className="page narrow">
      <header className="page-head">
        <h1>Shopping</h1>
        {data && <span className="caption">{data.items.length} to get</span>}
      </header>
      {writable && (
        <Panel title="Add items" actions={<Keys keys={["N"]} />}>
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
              ref={field}
              type="text"
              className="grow"
              aria-label="Items"
              placeholder="Milk, eggs, bread"
              maxLength={500}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <Button type="submit" tone="primary" busy={busy} disabled={!text.trim()}>
              Add
            </Button>
          </form>
        </Panel>
      )}
      <Panel title="To get">
        {!data ? (
          source?.status === "error" ? (
            <ErrorState title="The shopping list is unavailable.">{source.error}</ErrorState>
          ) : (
            <Skeleton lines={4} />
          )
        ) : data.items.length ? (
          <ul className="list rows">
            {data.items.map((item) => (
              <ShoppingRow key={item.id} item={item} writable={writable} removable />
            ))}
          </ul>
        ) : (
          <Empty>The list is empty.</Empty>
        )}
      </Panel>
      {data && data.got.length > 0 && (
        <Panel
          title="Got"
          actions={
            writable && (
              <Button
                tone="ghost"
                size="sm"
                onClick={() => void send(api.POST("/api/shopping/clear"))}
              >
                Clear got
              </Button>
            )
          }
        >
          <ul className="list rows">
            {data.got.map((item) => (
              <ShoppingRow key={item.id} item={item} writable={writable} removable />
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}
