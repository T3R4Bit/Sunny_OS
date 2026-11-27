import {
  type ButtonHTMLAttributes,
  Component,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from "react";

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

/** A glass surface. Blur is reserved for the shell layers, so panels never nest it. */
export function Panel({
  title,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("panel", className)}>
      {(title || actions) && (
        <header className="panel-head">
          {title && <h2 className="label">{title}</h2>}
          {actions && <div className="row">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export type ButtonTone = "default" | "action" | "alert" | "ghost";

export function Button({
  tone = "default",
  active,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: ButtonTone; active?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cx("btn", `btn-${tone}`, active && "btn-active", className)}
      {...props}
    />
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <fieldset className="segmented" aria-label={label}>
      {options.map((option) => (
        <Button
          key={option.value}
          active={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </Button>
      ))}
    </fieldset>
  );
}

export type Tone = "neutral" | "action" | "sunny" | "alert";

export function Tag({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx("tag", `tone-${tone}`)}>{children}</span>;
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="skeleton" role="status" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} style={{ width: `${90 - ((i * 23) % 50)}%` }} />
      ))}
    </div>
  );
}

/** Empty states state facts. */
export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

/** A value that ticks when it changes. */
export function Tick({ value, className }: { value: ReactNode; className?: string }) {
  return (
    <span key={String(value)} className={cx("tick", className)}>
      {value}
    </span>
  );
}

export function Stat({
  label,
  value,
  note,
  tone = "neutral",
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: Tone;
}) {
  return (
    <div className="stat">
      <span className="label">{label}</span>
      <Tick value={value} className={cx("stat-value", `tone-${tone}`)} />
      {note && <span className="faint mono">{note}</span>}
    </div>
  );
}

export function Meter({
  value,
  label,
  tone = "sunny",
}: {
  value: number | null | undefined;
  label: string;
  tone?: Tone;
}) {
  const clamped = Math.max(0, Math.min(100, value ?? 0));
  return (
    <div className="meter">
      <span className="meter-label">{label}</span>
      <svg viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
        <rect className="meter-track" width="100" height="4" />
        <rect className={cx("meter-fill", `tone-${tone}`)} width={clamped} height="4" />
      </svg>
      <span className="mono">{value == null ? "—" : Math.round(value)}</span>
    </div>
  );
}

export function Dialog({
  title,
  onClose,
  children,
  className,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const node = ref.current;
    if (node && !node.open) node.showModal();
    return () => node?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={cx("dialog glass", className)}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="dialog-body">
        <h2 id={id} className="label">
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}

/** One part failing never blanks the page. */
export class Boundary extends Component<
  { children: ReactNode; name: string },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (this.state.failed) {
      return <p className="empty">{this.props.name} could not be shown.</p>;
    }
    return this.props.children;
  }
}
