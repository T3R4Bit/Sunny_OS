import {
  Component,
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

/** A surface. Blur is reserved for the shell layers, so panels never nest it. */
export function Panel({
  title,
  actions,
  children,
  className,
  id,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <section className={cx("panel", className)} id={id}>
      {(title || actions) && (
        <header className="panel-head">
          {title && <h2 className="panel-title">{title}</h2>}
          {actions && <div className="row">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/** Primary is the one main action in view; danger removes or stops something. */
export type ButtonTone = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  tone = "secondary",
  size = "md",
  active,
  busy,
  className,
  disabled,
  ...props
}: ComponentProps<"button"> & {
  tone?: ButtonTone;
  size?: "sm" | "md";
  active?: boolean;
  /** Working on it: disabled, with a pulse, and announced as busy. */
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-busy={busy || undefined}
      disabled={disabled || busy}
      className={cx(
        "btn",
        `btn-${tone}`,
        size === "sm" && "btn-sm",
        active && "btn-active",
        className,
      )}
      {...props}
    />
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <fieldset className="segmented" aria-label={label}>
      {options.map((option) => (
        <Button
          key={option.value}
          active={option.value === value}
          disabled={disabled}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </Button>
      ))}
    </fieldset>
  );
}

export type Tone = "neutral" | "brand" | "warning" | "danger";

export function Tag({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cx("tag", `tone-${tone}`)}>{children}</span>;
}

/** How something is doing: ok, waiting on you, failing, or off. */
export type Health = "ok" | "warning" | "danger" | "off";

export function Status({ tone = "ok", children }: { tone?: Health; children: ReactNode }) {
  return <span className={cx("status", tone !== "ok" && `status-${tone}`)}>{children}</span>;
}

/** A key combination, for example `["G", "D"]` or `["Ctrl", "K"]`. */
export function Keys({ keys, label }: { keys: string[]; label?: string }) {
  const shown = keys.map((key) => <kbd key={key}>{key}</kbd>);
  if (!label) {
    return (
      <span className="keys" aria-hidden="true">
        {shown}
      </span>
    );
  }
  return (
    <span className="keys">
      <span className="keys" aria-hidden="true">
        {shown}
      </span>
      <span className="sr-only">{label}</span>
    </span>
  );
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

/** Empty states state facts, and offer the next step when there is one. */
export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  if (!action) return <p className="empty">{children}</p>;
  return (
    <div className="empty">
      <p>{children}</p>
      {action}
    </div>
  );
}

/** Something failed to load. Says what, and offers to try again. */
export function ErrorState({
  title = "Could not load this.",
  children,
  onRetry,
}: {
  title?: string;
  children?: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="state-error" role="alert">
      <p>
        <strong>{title}</strong> {children}
      </p>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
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
      {note && <span className="caption">{note}</span>}
    </div>
  );
}

/** A load reads quiet until it is high. */
export const loadTone = (value: number | null | undefined): Tone =>
  value == null ? "neutral" : value >= 90 ? "danger" : value >= 75 ? "warning" : "neutral";

export function Meter({
  value,
  label,
  tone = "brand",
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

/** A modal. The child marked `data-autofocus` takes focus when it opens, else the first control. */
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
    if (node && !node.open) {
      node.showModal();
      // React's autoFocus fires while the dialog is still closed, where nothing can take focus.
      node.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    return () => node?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={cx("dialog", className)}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="dialog-body">
        <h2 id={id} className="dialog-title">
          {title}
        </h2>
        {children}
      </div>
    </dialog>
  );
}

/**
 * Asks before something that cannot be undone. The confirming button names the action; Cancel is
 * focused first, so Enter never deletes by accident.
 */
export function Confirm({
  title,
  children,
  confirm,
  onConfirm,
  onClose,
}: {
  title: string;
  children?: ReactNode;
  /** The confirming button's label, for example "Delete" or "Revoke". */
  confirm: string;
  onConfirm: () => unknown;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={title} onClose={onClose}>
      {children}
      <div className="actions">
        <Button
          tone="danger"
          className="btn-solid"
          busy={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } finally {
              setBusy(false);
            }
          }}
        >
          {confirm}
        </Button>
        <Button data-autofocus onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Dialog>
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
      return (
        <ErrorState
          title={`${this.props.name} could not be shown.`}
          onRetry={() => this.setState({ failed: false })}
        />
      );
    }
    return this.props.children;
  }
}
