/** One value of a page, shown and edited the way its kind asks for. */
import { ago, Button, Tag } from "@sunny-os/ui";
import { useEffect, useId, useRef, useState } from "react";
import { confirmLink } from "../lib/core";
import { Link } from "../lib/router";
import { WRONG } from "./computed";
import { asNumber, asText, type Column, type Value } from "./database";
import { nameOf, type PageRow, pageHref } from "./model";

export function Cell({
  column,
  value,
  rows,
  editable,
  onChange,
}: {
  column: Column;
  value: Value | undefined;
  rows: PageRow[];
  editable: boolean;
  onChange: (value: Value | null) => void;
}) {
  const label = column.name;
  const text = asText(value);
  const options = column.options ?? [];
  switch (column.kind) {
    case "created":
    case "edited":
      return <span className="caption">{text && ago(text)}</span>;
    case "formula":
    case "rollup":
      return <Worked value={value} label={label} />;
    case "checkbox":
      return (
        <input
          type="checkbox"
          aria-label={label}
          checked={text.toLowerCase() === "true"}
          disabled={!editable}
          onChange={(e) => onChange(e.target.checked ? "true" : null)}
        />
      );
    case "select":
      if (!editable) return text ? <Tag>{text}</Tag> : null;
      return (
        <select
          className="cell-input"
          aria-label={label}
          value={text}
          onChange={(e) => onChange(e.target.value || null)}
        >
          <option value="" />
          {text && !options.includes(text) && <option value={text}>{text}</option>}
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    case "multi": {
      const chosen = Array.isArray(value)
        ? value
        : text
          ? text.split(",").map((v) => v.trim())
          : [];
      const all = [...options, ...chosen.filter((c) => !options.includes(c))];
      const tags = chosen.map((c) => <Tag key={c}>{c}</Tag>);
      if (!editable) return <span className="row wrap">{tags}</span>;
      return (
        <details className="cell-multi">
          <summary aria-label={`${label}: ${chosen.join(", ") || "none"}`}>
            <span className="row wrap">{tags}</span>
          </summary>
          <div className="cell-choices">
            {all.map((option) => (
              <label key={option} className="check">
                <input
                  type="checkbox"
                  checked={chosen.includes(option)}
                  onChange={(e) =>
                    onChange(
                      e.target.checked
                        ? all.filter((o) => o === option || chosen.includes(o))
                        : chosen.filter((c) => c !== option),
                    )
                  }
                />
                <span>{option}</span>
              </label>
            ))}
            {all.length === 0 && <p className="empty">Add choices in the column's settings.</p>}
          </div>
        </details>
      );
    }
    case "page":
      return <Pages {...{ label, value, rows, editable, onChange }} />;
    case "url":
      return (
        <span className="row">
          {editable && <TextInput label={label} value={text} onChange={onChange} />}
          {/^https?:\/\//.test(text) && (
            <button type="button" className="link" onClick={() => confirmLink(text)}>
              Open
            </button>
          )}
          {!editable && <span className="truncate">{text}</span>}
        </span>
      );
    case "date":
      if (!editable) return <span>{text}</span>;
      return (
        <input
          type="date"
          className={`cell-input ${text ? "" : "blank"}`}
          aria-label={label}
          value={/^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : ""}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
    default:
      if (!editable) return <span>{text}</span>;
      return (
        <TextInput
          label={label}
          value={text}
          number={column.kind === "number"}
          onChange={onChange}
        />
      );
  }
}

/** A cell that was worked out. It is changed through what it is worked out from. */
function Worked({ value, label }: { value: Value | undefined; label: string }) {
  if (Array.isArray(value)) {
    return (
      <span className="row wrap">
        {value.map((v) => (
          <Tag key={v}>{v}</Tag>
        ))}
      </span>
    );
  }
  if (value === "true" || value === "false") {
    return <input type="checkbox" aria-label={label} checked={value === "true"} disabled />;
  }
  const share = /^(\d{1,3})%$/.exec(value ?? "");
  if (share) {
    return (
      <span className="row">
        <progress max={100} value={Number(share[1])} aria-label={label} />
        <span className="mono">{value}</span>
      </span>
    );
  }
  return <span className={value === WRONG ? "tone-danger tinted" : ""}>{value}</span>;
}

/** The pages a cell names: one, or several in a list. */
function Pages({
  label,
  value,
  rows,
  editable,
  onChange,
}: {
  label: string;
  value: Value | undefined;
  rows: PageRow[];
  editable: boolean;
  onChange: (value: Value | null) => void;
}) {
  const chosen = (Array.isArray(value) ? value : [value ?? ""]).filter(Boolean);
  const [adding, setAdding] = useState(false);
  const put = (next: string[]) => onChange(next.length > 1 ? next : (next[0] ?? null));
  return (
    <span className="row wrap">
      {chosen.map((name) => {
        const page = rows.find((r) => r.path === name) ?? rows.find((r) => nameOf(r.path) === name);
        return (
          <span key={name} className="row">
            {page ? (
              <Link to={pageHref(page.path)} className="link truncate">
                {page.icon} {page.title}
              </Link>
            ) : (
              <span className="caption truncate">{nameOf(name)}</span>
            )}
            {editable && (
              <Button
                size="sm"
                tone="ghost"
                aria-label={chosen.length > 1 ? `Clear ${nameOf(name)}` : `Clear ${label}`}
                onClick={() => put(chosen.filter((c) => c !== name))}
              >
                Clear
              </Button>
            )}
          </span>
        );
      })}
      {editable && chosen.length > 0 && !adding && (
        <Button
          size="sm"
          tone="ghost"
          aria-label={`Add another to ${label}`}
          onClick={() => setAdding(true)}
        >
          Add
        </Button>
      )}
      {editable && (adding || !chosen.length) && (
        <PageInput
          label={label}
          rows={rows.filter((r) => !chosen.includes(r.path))}
          onPick={(path) => {
            setAdding(false);
            put([...chosen, path]);
          }}
        />
      )}
    </span>
  );
}

/**
 * Saves when it is left, when Enter is pressed, and when it goes away while it is typed in, as when
 * the page it is on gets its new name. Escape puts the old text back.
 */
function TextInput({
  label,
  value,
  number,
  onChange,
}: {
  label: string;
  value: string;
  number?: boolean;
  onChange: (value: string | null) => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const save = () => {
    if (text.trim() !== value) onChange(text.trim() || null);
  };
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => () => latest.current(), []);
  const wrong = number && text.trim() !== "" && asNumber(text) === null;
  return (
    <input
      type="text"
      className={`cell-input ${number ? "num" : ""}`}
      aria-label={label}
      aria-invalid={wrong || undefined}
      inputMode={number ? "decimal" : undefined}
      maxLength={2000}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          event.stopPropagation();
          setText(value);
        }
      }}
      onBlur={save}
    />
  );
}

function PageInput({
  label,
  rows,
  onPick,
}: {
  label: string;
  rows: PageRow[];
  onPick: (path: string) => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  return (
    <>
      <input
        type="text"
        className="cell-input"
        aria-label={label}
        placeholder="Find a page"
        list={id}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (rows.some((r) => r.path === e.target.value)) onPick(e.target.value);
        }}
      />
      <datalist id={id}>
        {rows
          .filter((r) => !r.folder_only && !r.read_only)
          .map((r) => (
            <option key={r.path} value={r.path} />
          ))}
      </datalist>
    </>
  );
}
