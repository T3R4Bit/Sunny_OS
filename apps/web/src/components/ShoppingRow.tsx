import { unwrap, type WidgetData } from "@sunny-os/api";
import { Button } from "@sunny-os/ui";
import { api, report } from "../lib/core";

export type ShoppingItem = WidgetData["shopping"]["items"][number];

const send = (request: Parameters<typeof unwrap>[0]) => unwrap(request).catch(report);

/** One thing to get, ticked off where it is shown. */
export function ShoppingRow({
  item,
  writable,
  removable,
}: {
  item: ShoppingItem;
  writable: boolean;
  removable?: boolean;
}) {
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
      {writable && removable && (
        <Button
          tone="ghost"
          size="sm"
          aria-label={`Remove ${item.name}`}
          onClick={() => void send(api.DELETE("/api/shopping/{item_id}", { params }))}
        >
          Remove
        </Button>
      )}
    </li>
  );
}
