/** A column's settings: its name, what it holds, and how a formula or a rollup is worked out. */
import { Button, Confirm, Dialog } from "@sunny-os/ui";
import { useRef, useState } from "react";
import { type Related, SHOWS, worked } from "./computed";
import { type Column, type Info, KINDS, NAME, type Row } from "./database";
import { FormulaError, FUNCTIONS, words } from "./formula";

export function ColumnDialog({
  column,
  info,
  rows,
  related,
  onSave,
  onClose,
}: {
  column: Column | null;
  info: Info;
  rows: Row[];
  related: Related;
  onSave: (next: (info: Info) => Info, renamed?: { old: string; new: string }) => Promise<void>;
  onClose: () => void;
}) {
  const columns = info.columns ?? [];
  const pageColumns = columns.filter((c) => c.kind === "page");
  const [name, setName] = useState(column?.name ?? "");
  const [kind, setKind] = useState<Column["kind"]>(column?.kind ?? "text");
  const [options, setOptions] = useState((column?.options ?? []).join("\n"));
  const [formula, setFormula] = useState(column?.formula ?? "");
  const [relation, setRelation] = useState(column?.relation || pageColumns[0]?.name || "");
  const [target, setTarget] = useState(column?.target ?? "");
  const [show, setShow] = useState<NonNullable<Column["show"]>>(column?.show ?? "list");
  const [deleting, setDeleting] = useState(false);
  const at = column ? columns.findIndex((c) => c.name === column.name) : -1;
  const clean = name.trim();
  const taken =
    clean.toLowerCase() === NAME.toLowerCase() ||
    columns.some((c) => c !== column && c.name.toLowerCase() === clean.toLowerCase());
  const rolls = kind === "rollup";
  const draft: Column = {
    name: clean,
    kind,
    options: options
      .split("\n")
      .map((o) => o.trim())
      .filter((o, i, all) => o && all.indexOf(o) === i),
    formula: kind === "formula" ? formula.trim() : "",
    relation: rolls ? relation : "",
    target: rolls ? target.trim() : "",
    show: rolls ? show : "list",
  };
  // Properties the named pages are seen to have. Any other may be typed as well.
  const targets = [...new Set(Object.values(related ?? {}).flatMap((p) => Object.keys(p.props)))];
  const shift = (by: number) =>
    void onSave((now) => {
      const next = [...(now.columns ?? [])];
      next.splice(at + by, 0, ...next.splice(at, 1));
      return { ...now, columns: next };
    });

  return (
    <Dialog title={column ? "Column" : "New column"} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void onSave(
            (now) => ({
              ...now,
              columns: column
                ? now.columns?.map((c) => (c.name === clean ? draft : c))
                : [...(now.columns ?? []), draft],
            }),
            column && column.name !== clean ? { old: column.name, new: clean } : undefined,
          );
        }}
      >
        <label className="field">
          Name
          <input
            type="text"
            data-autofocus
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {taken && clean && <span className="field-hint">That name is taken.</span>}
        </label>
        <label className="field">
          Holds
          <select value={kind} onChange={(e) => setKind(e.target.value as Column["kind"])}>
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        {(kind === "select" || kind === "multi") && (
          <label className="field">
            Choices, one on each line
            <textarea rows={5} value={options} onChange={(e) => setOptions(e.target.value)} />
          </label>
        )}
        {kind === "formula" && (
          <FormulaField
            value={formula}
            onChange={setFormula}
            draft={draft}
            info={info}
            row={rows[0]}
            related={related}
          />
        )}
        {rolls && !pageColumns.length && (
          <p className="caption">
            A rollup reads the pages that another column names. Add a column of Pages first.
          </p>
        )}
        {rolls && pageColumns.length > 0 && (
          <>
            <label className="field">
              Of the pages in
              <select value={relation} onChange={(e) => setRelation(e.target.value)}>
                {pageColumns.map((c) => (
                  <option key={c.name}>{c.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Their property
              <input
                type="text"
                list="rollup-targets"
                maxLength={40}
                placeholder={NAME}
                value={target}
                onChange={(e) => setTarget(e.target.value)}
              />
              <datalist id="rollup-targets">
                {targets.map((t) => (
                  <option key={t} value={t} />
                ))}
              </datalist>
            </label>
            <label className="field">
              Show
              <select value={show} onChange={(e) => setShow(e.target.value as typeof show)}>
                {SHOWS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        <div className="actions">
          <Button
            type="submit"
            tone="primary"
            disabled={!clean || taken || (rolls && !pageColumns.length)}
          >
            {column ? "Save" : "Add"}
          </Button>
          {column && (
            <>
              <Button disabled={at <= 0} onClick={() => shift(-1)}>
                Move left
              </Button>
              <Button disabled={at >= columns.length - 1} onClick={() => shift(1)}>
                Move right
              </Button>
              <Button tone="danger" onClick={() => setDeleting(true)}>
                Delete column
              </Button>
            </>
          )}
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
      {deleting && column && (
        <Confirm
          title={`Delete the column ${column.name}?`}
          confirm="Delete column"
          onClose={() => setDeleting(false)}
          onConfirm={() =>
            onSave((now) => ({
              ...now,
              columns: now.columns?.filter((c) => c.name !== column.name),
            }))
          }
        >
          <p>
            Each row keeps what it holds as a property, so adding the column again brings it back.
          </p>
        </Confirm>
      )}
    </Dialog>
  );
}

/** A formula, with what it gives for the first row or what is wrong with it while it is typed. */
function FormulaField({
  value,
  onChange,
  draft,
  info,
  row,
  related,
}: {
  value: string;
  onChange: (value: string) => void;
  draft: Column;
  info: Info;
  row: Row | undefined;
  related: Related;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const others = (info.columns ?? []).filter((c) => c.name !== draft.name);
  let said = "";
  let wrong = false;
  if (value.trim() && row) {
    try {
      const found = worked(row, draft, { ...info, columns: [...others, draft] }, related);
      said = `${row.title}: ${words(found) || "empty"}`;
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error;
      said = error.message;
      wrong = true;
    }
  }
  return (
    <div className="field">
      <label htmlFor="formula">Formula</label>
      <textarea
        id="formula"
        ref={field}
        className="mono"
        rows={3}
        maxLength={2000}
        spellCheck={false}
        placeholder={'prop("Price") * prop("Count")'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <span className={wrong ? "tone-danger tinted" : "field-hint"} role="status">
        {said}
      </span>
      <div className="row wrap">
        {[NAME, ...others.map((c) => c.name)].map((name) => (
          <Button
            key={name}
            size="sm"
            tone="ghost"
            onClick={() => {
              const at = field.current?.selectionStart ?? value.length;
              onChange(`${value.slice(0, at)}prop("${name}")${value.slice(at)}`);
              field.current?.focus();
            }}
          >
            {name}
          </Button>
        ))}
      </div>
      <details>
        <summary className="caption">What it can do</summary>
        <p className="caption">
          + - * / % ^, == != &gt; &lt;, and, or, not, and yes ? one : other. Functions:{" "}
          {FUNCTIONS.join(", ")}. Both length(x) and x.length() work.
        </p>
      </details>
    </div>
  );
}
