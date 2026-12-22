/** A page's rows as a table, a board, cards, a list or a month. */
import { unwrap } from "@sunny-os/api";
import { Button, Dialog, Empty, ErrorState, Skeleton, weekday } from "@sunny-os/ui";
import { useMemo, useRef, useState } from "react";
import { api, report } from "../lib/core";
import { Cell } from "./Cell";
import { ColumnDialog } from "./ColumnDialog";
import { addMonths, dayOf, daysFrom, monthName, range } from "./calendar";
import { filled } from "./computed";
import {
  asText,
  type Chips,
  type Column,
  cell,
  chipsOf,
  type Filter,
  type Info,
  lanes,
  merged,
  NAME,
  type Narrow,
  NO_NARROW,
  narrowed,
  narrowing,
  pickedValues,
  type Row,
  shownRows,
  starting,
  TOTALS,
  type Total,
  total,
  type Value,
  type View,
} from "./database";
import { vaultFiles } from "./files";
import type { PageRow } from "./model";
import { Cover } from "./PageHead";
import { Timeline } from "./TimelineView";
import { useDatabase } from "./useDatabase";

const VIEWS: { value: View["kind"]; label: string }[] = [
  { value: "table", label: "Table" },
  { value: "board", label: "Board" },
  { value: "gallery", label: "Gallery" },
  { value: "list", label: "List" },
  { value: "calendar", label: "Calendar" },
  { value: "timeline", label: "Timeline" },
];
const OPS: Filter["op"][] = [
  "is",
  "is not",
  "contains",
  "lacks",
  "is empty",
  "is not empty",
  "before",
  "after",
  "more than",
  "less than",
];
const TOTAL_NAMES: Record<Total, string> = {
  filled: "Filled",
  sum: "Sum",
  average: "Average",
  least: "Least",
  most: "Most",
};

export function DatabaseView({
  path,
  pages,
  editable,
  onPeek,
}: {
  path: string;
  pages: PageRow[];
  editable: boolean;
  /** Opens a row beside the database. */
  onPeek: (path: string) => void;
}) {
  const data = useDatabase(path);
  const { reload } = data;
  const key = `sunny.view:${path}`;
  const [chosen, setChosen] = useState(() => localStorage.getItem(key) ?? "");
  const [dialog, setDialog] = useState<"filter" | "view" | "new" | null>(null);
  const [column, setColumn] = useState<Column | "new" | null>(null);
  const [narrow, setNarrow] = useState<Narrow>(NO_NARROW);

  if (data.error && !data.data) return <ErrorState onRetry={reload}>{data.error}</ErrorState>;
  if (!data.data) return <Skeleton lines={5} />;
  const { info, rows } = data.data;
  const views: View[] = info.views?.length
    ? info.views
    : [{ name: "Table", kind: "table" } as View];
  const view = views.find((v) => v.name === chosen) ?? views[0]!;
  const columns = info.columns ?? [];
  const { related } = data.data;
  const worked = filled(rows, info, related);
  const chips = chipsOf(worked, info);
  const shown = shownRows(narrowed(worked, info, narrow), info, view);
  const narrowed_ = narrowing(narrow);

  const save = async (next: Info) => {
    const before = data.data;
    data.set((now) => now && { ...now, info: next });
    try {
      const sent = unwrap(api.PUT("/api/pages/database", { body: { path, info: next } }));
      data.set(await data.send(sent));
    } catch (error) {
      data.set(before);
      report(error);
    }
  };
  const change = (next: Partial<View>) =>
    save({ ...info, views: views.map((v) => (v === view ? { ...v, ...next } : v)) });
  const pick = (name: string) => {
    localStorage.setItem(key, name);
    setChosen(name);
  };
  const set = (row: Row, name: string, value: Value | null) => put(row, { [name]: value });
  const put = async (row: Row, values: Record<string, Value | null>) => {
    const before = data.data;
    data.set(
      (now) =>
        now && {
          ...now,
          rows: now.rows.map((r) => {
            if (r.path !== row.path) return r;
            const props = { ...r.props };
            for (const [name, value] of Object.entries(values)) {
              if (value === null) delete props[name];
              else props[name] = value;
            }
            return { ...r, props };
          }),
        },
    );
    try {
      await data.send(
        unwrap(api.PATCH("/api/pages/item", { body: { path: row.path, props: values } })),
      );
    } catch (error) {
      data.set(before);
      report(error);
    }
  };
  const add = async (props: Record<string, Value> = {}) => {
    try {
      const made = await unwrap(
        api.POST("/api/pages/database/row", {
          body: {
            path,
            title: "Untitled",
            text: "",
            props: merged(info, starting(view, info), pickedValues(info, narrow), props),
          },
        }),
      );
      reload();
      onPeek(made.path);
    } catch (error) {
      report(error);
    }
  };
  const parts: Parts = { info, view, rows: shown, pages, editable, columns, set, add, onPeek };

  return (
    <section className="database" aria-label="Database">
      <div className="row wrap database-bar">
        <div className="row wrap" role="tablist" aria-label="Views">
          {views.map((v) => (
            <Button
              key={v.name}
              size="sm"
              tone="ghost"
              role="tab"
              aria-selected={v === view}
              active={v === view}
              onClick={() => pick(v.name)}
            >
              {v.name}
            </Button>
          ))}
          {editable && (
            <Button size="sm" tone="ghost" aria-label="New view" onClick={() => setDialog("new")}>
              +
            </Button>
          )}
        </div>
        {editable && (
          <div className="row wrap">
            <Button size="sm" tone="ghost" onClick={() => setDialog("filter")}>
              Filter and sort
              {view.filters?.length || view.sort
                ? ` (${(view.filters?.length ?? 0) + (view.sort ? 1 : 0)})`
                : ""}
            </Button>
            <Button size="sm" tone="ghost" onClick={() => setDialog("view")}>
              View
            </Button>
            <Button size="sm" tone="ghost" onClick={() => setColumn("new")}>
              Add column
            </Button>
            <Button size="sm" tone="primary" onClick={() => void add()}>
              New row
            </Button>
          </div>
        )}
      </div>
      {(chips.length > 0 || rows.length > 6) && rows.length > 0 && (
        <NarrowBar chips={chips} narrow={narrow} onChange={setNarrow} />
      )}
      {view.kind === "board" ? (
        <Board {...parts} />
      ) : view.kind === "gallery" ? (
        <Gallery {...parts} />
      ) : view.kind === "list" ? (
        <List {...parts} />
      ) : view.kind === "calendar" ? (
        <Month {...parts} />
      ) : view.kind === "timeline" ? (
        <Timeline {...parts} set={put} />
      ) : (
        <Table {...parts} onColumn={setColumn} onTotal={(totals) => void change({ totals })} />
      )}
      {shown.length === 0 && (
        <Empty>
          {!rows.length
            ? "No rows yet."
            : narrowed_
              ? "No row has all of that."
              : "No row passes this view's filters."}
        </Empty>
      )}
      {column && (
        <ColumnDialog
          column={column === "new" ? null : column}
          info={info}
          rows={rows}
          related={related}
          onClose={() => setColumn(null)}
          onSave={async (next, renamed) => {
            setColumn(null);
            let now = info;
            if (renamed) {
              try {
                const done = await unwrap(
                  api.POST("/api/pages/database/rename", { body: { path, ...renamed } }),
                );
                now = done.info;
              } catch (error) {
                return report(error);
              }
            }
            await save(next(now));
          }}
        />
      )}
      {dialog === "filter" && (
        <FilterDialog
          info={info}
          view={view}
          onClose={() => setDialog(null)}
          onSave={(next) => {
            setDialog(null);
            void change(next);
          }}
        />
      )}
      {(dialog === "view" || dialog === "new") && (
        <ViewDialog
          info={info}
          view={dialog === "view" ? view : null}
          taken={views.filter((v) => dialog === "new" || v !== view).map((v) => v.name)}
          onClose={() => setDialog(null)}
          onDelete={
            views.length > 1 && dialog === "view"
              ? () => {
                  setDialog(null);
                  void save({ ...info, views: views.filter((v) => v !== view) });
                }
              : undefined
          }
          onSave={(next) => {
            setDialog(null);
            pick(next.name);
            void (dialog === "new" ? save({ ...info, views: [...views, next] }) : change(next));
          }}
        />
      )}
    </section>
  );
}

interface Parts {
  info: Info;
  view: View;
  rows: Row[];
  pages: PageRow[];
  editable: boolean;
  columns: Column[];
  set: (row: Row, name: string, value: Value | null) => Promise<void>;
  add: (props?: Record<string, Value>) => Promise<void>;
  onPeek: (path: string) => void;
}

const visible = ({ columns, view }: Parts) => columns.filter((c) => !view.hidden?.includes(c.name));

function Title({ row, onPeek }: { row: Row; onPeek: (path: string) => void }) {
  return (
    <button type="button" className="row-title truncate" onClick={() => onPeek(row.path)}>
      {row.icon && <span aria-hidden="true">{row.icon} </span>}
      {row.title}
    </button>
  );
}

function Table(
  parts: Parts & {
    onColumn: (column: Column) => void;
    onTotal: (totals: Record<string, Total>) => void;
  },
) {
  const { rows, view, pages, editable, set, onPeek, onColumn, onTotal } = parts;
  const columns = visible(parts);
  const totals = (view.totals ?? {}) as Record<string, Total>;
  return (
    <div className="table-scroll">
      <table className="data database-table">
        <thead>
          <tr>
            <th scope="col">{NAME}</th>
            {columns.map((c) => (
              <th scope="col" key={c.name}>
                {editable ? (
                  <button type="button" className="column-name" onClick={() => onColumn(c)}>
                    {c.name}
                  </button>
                ) : (
                  c.name
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.path}>
              <td>
                <Title row={row} onPeek={onPeek} />
              </td>
              {columns.map((c) => (
                <td key={c.name}>
                  <Cell
                    column={c}
                    value={cell(row, c)}
                    rows={pages}
                    editable={editable}
                    onChange={(value) => void set(row, c.name, value)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {rows.length > 0 && (
          <tfoot>
            <tr>
              <td className="caption">
                {rows.length} {rows.length === 1 ? "row" : "rows"}
              </td>
              {columns.map((c) => (
                <td key={c.name}>
                  <div className="total">
                    <span className="mono">
                      {totals[c.name] ? total(rows, c, totals[c.name]!) : ""}
                    </span>
                    {editable && (
                      <select
                        aria-label={`Total of ${c.name}`}
                        value={totals[c.name] ?? ""}
                        onChange={(e) => {
                          const { [c.name]: _, ...rest } = totals;
                          const kind = e.target.value as Total | "";
                          onTotal(kind ? { ...rest, [c.name]: kind } : rest);
                        }}
                      >
                        <option value="">Total</option>
                        {TOTALS.map((t) => (
                          <option key={t} value={t}>
                            {TOTAL_NAMES[t]}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** The filled cells of a row in a few words, for cards. */
/** Kinds of cell whose value says nothing without its column's name, such as a bare 50. */
const NAMED = new Set<string>(["number", "formula", "rollup", "date", "created", "edited"]);

function Facts({ row, parts, skip }: { row: Row; parts: Parts; skip?: string }) {
  const facts = visible(parts)
    .filter((c) => c.name !== skip && asText(cell(row, c)))
    .slice(0, 5);
  return (
    <>
      {facts.map((c) => (
        <span key={c.name} className="card-fact">
          {NAMED.has(c.kind ?? "text") ? (
            <span className="card-label">{c.name} </span>
          ) : (
            <span className="sr-only">{c.name}: </span>
          )}
          <Cell
            column={c}
            value={cell(row, c)}
            rows={parts.pages}
            editable={false}
            onChange={() => undefined}
          />
        </span>
      ))}
    </>
  );
}

function Board(parts: Parts) {
  const { rows, info, view, editable, set, add, onPeek } = parts;
  const [over, setOver] = useState<string | null>(null);
  const dragged = useRef<Row | null>(null);
  const column = info.columns?.find((c) => c.name === view.group);
  if (!column) return <Empty>Choose a column for the lanes under View.</Empty>;
  const put = (row: Row, value: string) =>
    set(row, column.name, value ? (column.kind === "multi" ? [value] : value) : null);
  return (
    <div className="lanes">
      {lanes(rows, info, column.name).map((lane) => (
        <section
          key={lane.value}
          className="lane"
          data-over={over === lane.value || undefined}
          onDragOver={(event) => {
            if (!dragged.current || !editable) return;
            event.preventDefault();
            setOver(lane.value);
          }}
          onDragLeave={() => setOver((now) => (now === lane.value ? null : now))}
          onDrop={(event) => {
            event.preventDefault();
            setOver(null);
            const row = dragged.current;
            dragged.current = null;
            if (row) void put(row, lane.value);
          }}
        >
          <header className="row spread">
            <h3 className="label">{lane.value || `No ${column.name}`}</h3>
            <span className="caption">{lane.rows.length}</span>
          </header>
          {lane.rows.map((row) => (
            <article
              key={row.path}
              className="lane-card"
              draggable={editable}
              onDragStart={(event) => {
                dragged.current = row;
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", row.title);
              }}
              onDragEnd={() => {
                dragged.current = null;
                setOver(null);
              }}
            >
              <Title row={row} onPeek={onPeek} />
              <Facts row={row} parts={parts} skip={column.name} />
              {editable && (
                <label className="lane-move">
                  <span className="sr-only">Lane of {row.title}</span>
                  <select value={lane.value} onChange={(e) => void put(row, e.target.value)}>
                    {!lane.value && <option value="" />}
                    {lanes(rows, info, column.name)
                      .filter((l) => l.value)
                      .map((l) => (
                        <option key={l.value} value={l.value}>
                          {l.value}
                        </option>
                      ))}
                  </select>
                </label>
              )}
            </article>
          ))}
          {editable && (
            <Button
              size="sm"
              tone="ghost"
              onClick={() => void add(starting(view, info, lane.value))}
            >
              New row
            </Button>
          )}
        </section>
      ))}
    </div>
  );
}

/** A search, and the choices of each select and multi-select to narrow the rows by. */
function NarrowBar({
  chips,
  narrow,
  onChange,
}: {
  chips: Chips[];
  narrow: Narrow;
  onChange: (next: Narrow) => void;
}) {
  const toggle = (name: string, value: string) => {
    const now = narrow.picked[name] ?? [];
    const next = now.includes(value) ? now.filter((v) => v !== value) : [...now, value];
    onChange({ ...narrow, picked: { ...narrow.picked, [name]: next } });
  };
  return (
    <div className="database-narrow" role="search">
      <div className="row wrap">
        <input
          type="search"
          aria-label="Search the rows"
          placeholder="Search"
          maxLength={200}
          value={narrow.text}
          onChange={(e) => onChange({ ...narrow, text: e.target.value })}
          onKeyDown={(e) => e.key === "Escape" && onChange({ ...narrow, text: "" })}
        />
        {narrowing(narrow) && (
          <Button size="sm" tone="ghost" onClick={() => onChange(NO_NARROW)}>
            Clear
          </Button>
        )}
      </div>
      {chips.map(({ column, values }) => (
        <div
          key={column.name}
          className="row wrap narrow-chips"
          role="group"
          aria-label={column.name}
        >
          <span className="label">{column.name}</span>
          {values.map((value) => {
            const on = narrow.picked[column.name]?.includes(value) ?? false;
            return (
              <button
                key={value}
                type="button"
                className="narrow-chip"
                aria-pressed={on}
                onClick={() => toggle(column.name, value)}
              >
                {value}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function Gallery(parts: Parts) {
  return (
    <div className="gallery">
      {parts.rows.map((row) => (
        <Card key={row.path} row={row} parts={parts} />
      ))}
    </div>
  );
}

function Card({ row, parts }: { row: Row; parts: Parts }) {
  const cover = asText(row.props.cover);
  const files = useMemo(() => vaultFiles(row.path), [row.path]);
  return (
    <article className="gallery-card" data-pictured={cover ? true : undefined}>
      {cover ? (
        <Cover value={cover} files={files} />
      ) : (
        <span className="gallery-icon" aria-hidden="true">
          {row.icon || row.title.slice(0, 1).toUpperCase()}
        </span>
      )}
      <Title row={row} onPeek={parts.onPeek} />
      {row.summary && <p className="caption">{row.summary}</p>}
      <Facts row={row} parts={parts} />
    </article>
  );
}

function List(parts: Parts) {
  return (
    <ul className="list rows">
      {parts.rows.map((row) => (
        <li key={row.path} className="spread">
          <span className="grow truncate">
            <Title row={row} onPeek={parts.onPeek} />
          </span>
          <span className="row wrap">
            <Facts row={row} parts={parts} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function Month(parts: Parts) {
  const { rows, info, view, editable, add, onPeek } = parts;
  const today = dayOf(new Date());
  const [day, setDay] = useState(today);
  const column = info.columns?.find((c) => c.name === view.date);
  if (!column) return <Empty>Choose a date column under View.</Empty>;
  const shown = range("month", day);
  return (
    <>
      <div className="row">
        <span className="strong">{monthName(day)}</span>
        <Button size="sm" aria-label="Earlier" onClick={() => setDay(addMonths(day, -1))}>
          ‹
        </Button>
        <Button size="sm" onClick={() => setDay(today)}>
          Today
        </Button>
        <Button size="sm" aria-label="Later" onClick={() => setDay(addMonths(day, 1))}>
          ›
        </Button>
      </div>
      <div className="month database-month">
        {daysFrom(shown.start, 7).map((d) => (
          <span key={d} className="label month-name">
            {weekday(d)}
          </span>
        ))}
        {daysFrom(shown.start, shown.days).map((d) => (
          <div
            key={d}
            className="month-day"
            data-today={d === today || undefined}
            data-outside={!d.startsWith(day.slice(0, 7)) || undefined}
            onClick={(event) => {
              const own = event.target === event.currentTarget;
              if (own && editable && column.kind === "date") void add({ [column.name]: d });
            }}
          >
            <span className="mono">{+d.slice(8)}</span>
            {rows
              .filter((r) => asText(cell(r, column)).slice(0, 10) === d)
              .map((r) => (
                <button key={r.path} type="button" className="chip" onClick={() => onPeek(r.path)}>
                  <span className="truncate">
                    {r.icon} {r.title}
                  </span>
                </button>
              ))}
          </div>
        ))}
      </div>
    </>
  );
}

// ── settings ─────────────────────────────────────────────────────────────────

const namesOf = (info: Info) => [NAME, ...(info.columns ?? []).map((c) => c.name)];

function FilterDialog({
  info,
  view,
  onSave,
  onClose,
}: {
  info: Info;
  view: View;
  onSave: (next: Partial<View>) => void;
  onClose: () => void;
}) {
  const [filters, setFilters] = useState<Filter[]>(view.filters ?? []);
  const [sort, setSort] = useState(view.sort ?? "");
  const [descending, setDescending] = useState(view.descending ?? false);
  const put = (i: number, next: Partial<Filter>) =>
    setFilters(filters.map((f, n) => (n === i ? { ...f, ...next } : f)));
  return (
    <Dialog title="Filter and sort" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({ filters, sort, descending });
        }}
      >
        {filters.map((f, i) => {
          const column = info.columns?.find((c) => c.name === f.column);
          const choices = column?.kind === "checkbox" ? ["true", "false"] : (column?.options ?? []);
          return (
            <div key={i} className="row wrap">
              <select
                aria-label="Column"
                value={f.column}
                onChange={(e) => put(i, { column: e.target.value, value: "" })}
              >
                {namesOf(info).map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
              <select
                aria-label="Test"
                value={f.op}
                onChange={(e) => put(i, { op: e.target.value as Filter["op"] })}
              >
                {OPS.map((op) => (
                  <option key={op}>{op}</option>
                ))}
              </select>
              {!f.op.endsWith("empty") &&
                (choices.length ? (
                  <select
                    aria-label="Value"
                    value={f.value}
                    onChange={(e) => put(i, { value: e.target.value })}
                  >
                    <option value="" />
                    {choices.map((c) => (
                      <option key={c}>{c}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={column?.kind === "date" ? "date" : "text"}
                    aria-label="Value"
                    maxLength={200}
                    value={f.value}
                    onChange={(e) => put(i, { value: e.target.value })}
                  />
                ))}
              <Button
                size="sm"
                tone="ghost"
                onClick={() => setFilters(filters.filter((_, n) => n !== i))}
              >
                Remove
              </Button>
            </div>
          );
        })}
        <Button
          size="sm"
          onClick={() => setFilters([...filters, { column: NAME, op: "contains", value: "" }])}
        >
          Add a filter
        </Button>
        <div className="row wrap">
          <label className="field">
            Sort by
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="">Their own order</option>
              {namesOf(info).map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={descending}
              onChange={(e) => setDescending(e.target.checked)}
            />
            <span>Highest or latest first</span>
          </label>
        </div>
        <div className="actions">
          <Button type="submit" tone="primary">
            Save
          </Button>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function ViewDialog({
  info,
  view,
  taken,
  onSave,
  onDelete,
  onClose,
}: {
  info: Info;
  view: View | null;
  taken: string[];
  onSave: (view: View) => void;
  onDelete: (() => void) | undefined;
  onClose: () => void;
}) {
  const columns = info.columns ?? [];
  const lanesFrom = columns.filter((c) => c.kind === "select" || c.kind === "multi");
  const dates = columns.filter(
    (c) => c.kind && ["date", "created", "edited", "formula", "rollup"].includes(c.kind),
  );
  const [name, setName] = useState(view?.name ?? "");
  const [kind, setKind] = useState<View["kind"]>(view?.kind ?? "board");
  const [group, setGroup] = useState(view?.group || lanesFrom[0]?.name || "");
  const [date, setDate] = useState(view?.date || dates[0]?.name || "");
  const [end, setEnd] = useState(
    view ? (view.end ?? "") : (dates.find((c) => /\bend\b|until/i.test(c.name))?.name ?? ""),
  );
  const [hidden, setHidden] = useState(view?.hidden ?? []);
  const clean = name.trim() || (VIEWS.find((v) => v.value === kind)?.label ?? "");
  const used = taken.some((t) => t.toLowerCase() === clean.toLowerCase());
  return (
    <Dialog title={view ? "View" : "New view"} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({ ...(view ?? {}), name: clean, kind, group, date, end, hidden } as View);
        }}
      >
        <label className="field">
          Shown as
          <select value={kind} onChange={(e) => setKind(e.target.value as View["kind"])}>
            {VIEWS.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Name
          <input
            type="text"
            maxLength={60}
            placeholder={clean}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {used && <span className="field-hint">That name is taken.</span>}
        </label>
        {kind === "board" && (
          <label className="field">
            Lanes from
            <select value={group} onChange={(e) => setGroup(e.target.value)}>
              {lanesFrom.map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </select>
            {!lanesFrom.length && <span className="field-hint">Add a Select column first.</span>}
          </label>
        )}
        {(kind === "calendar" || kind === "timeline") && (
          <label className="field">
            {kind === "timeline" ? "Starts on" : "Days from"}
            <select value={date} onChange={(e) => setDate(e.target.value)}>
              {dates.map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </select>
            {!dates.length && <span className="field-hint">Add a Date column first.</span>}
          </label>
        )}
        {kind === "timeline" && (
          <label className="field">
            Ends on
            <select value={end} onChange={(e) => setEnd(e.target.value)}>
              <option value="">The same day</option>
              {dates
                .filter((c) => c.name !== date)
                .map((c) => (
                  <option key={c.name}>{c.name}</option>
                ))}
            </select>
          </label>
        )}
        <fieldset className="stack tight">
          <legend className="label">Columns to show</legend>
          {columns.map((c) => (
            <label key={c.name} className="check">
              <input
                type="checkbox"
                checked={!hidden.includes(c.name)}
                onChange={(e) =>
                  setHidden(
                    e.target.checked ? hidden.filter((h) => h !== c.name) : [...hidden, c.name],
                  )
                }
              />
              <span>{c.name}</span>
            </label>
          ))}
        </fieldset>
        <div className="actions">
          <Button type="submit" tone="primary" disabled={used}>
            {view ? "Save" : "Add"}
          </Button>
          {onDelete && (
            <Button tone="danger" onClick={onDelete}>
              Delete view
            </Button>
          )}
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
