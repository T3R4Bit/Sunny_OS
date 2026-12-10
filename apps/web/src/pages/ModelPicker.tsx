/**
 * Hermes's model picker: the providers it is signed in to and their models. Choosing for a chat
 * lasts for that chat; the default is what new chats start with. Keys are set up in Hermes.
 */
import { type Schemas, unwrap } from "@sunny-os/api";
import { Button, Dialog, Empty, ErrorState, Panel, Skeleton } from "@sunny-os/ui";
import { useEffect, useState } from "react";
import { api, report } from "../lib/core";
import { useResource } from "../lib/hooks";

type Options = Schemas["ModelOptions"];
type Result = Schemas["ModelResult"];
type Pick = { provider: string; model: string };

const SHOWN = 60;

function useOptions(profile: string) {
  return useResource<Options>(
    () => unwrap(api.GET("/api/models", { params: { query: { profile } } })),
    `models:${profile}`,
  );
}

function PickerDialog({
  title,
  profile,
  current,
  apply,
  onClose,
}: {
  title: string;
  profile: string;
  current?: string;
  apply: (pick: Pick, confirm: boolean) => Promise<Result>;
  onClose: () => void;
}) {
  const options = useOptions(profile);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [asking, setAsking] = useState<(Pick & { message: string }) | null>(null);
  const [done, setDone] = useState("");
  const data = options.data;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const now = current || data?.model;

  const choose = async (pick: Pick, confirm: boolean) => {
    setBusy(true);
    try {
      const result = await apply(pick, confirm);
      if (!result.applied) {
        setAsking({ ...pick, message: result.confirm_message });
        return;
      }
      const note = [result.deferred ? "It takes over after the current reply." : "", result.warning]
        .filter(Boolean)
        .join(" ");
      if (note) setDone(note);
      else onClose();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={title} onClose={onClose}>
      {done ? (
        <div className="stack">
          <p>{done}</p>
          <div className="actions">
            <Button tone="primary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : asking ? (
        <div className="stack">
          <p>{asking.message}</p>
          <div className="actions">
            <Button tone="primary" busy={busy} onClick={() => void choose(asking, true)}>
              Use {asking.model}
            </Button>
            <Button tone="ghost" onClick={() => setAsking(null)}>
              Back
            </Button>
          </div>
        </div>
      ) : (
        <div className="stack">
          <div className="row">
            <input
              type="search"
              className="grow"
              aria-label="Search models"
              placeholder="Search models"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Button
              busy={refreshing}
              disabled={busy || !data}
              onClick={async () => {
                setRefreshing(true);
                try {
                  options.set(
                    await unwrap(
                      api.GET("/api/models", {
                        params: { query: { profile, refresh: true } },
                      }),
                    ),
                  );
                } catch (error) {
                  report(error);
                } finally {
                  setRefreshing(false);
                }
              }}
            >
              Refresh
            </Button>
          </div>
          {options.error && (
            <ErrorState title="Models are unavailable." onRetry={options.reload}>
              {options.error}
            </ErrorState>
          )}
          {!data && !options.error && <Skeleton lines={6} />}
          {data && !data.providers.length && (
            <Empty>Hermes is not signed in to any model provider. Add one in Hermes.</Empty>
          )}
          <div className="model-list">
            {data?.providers.map((provider) => {
              const found = provider.models.filter((model) => {
                const text = `${provider.name} ${model}`.toLowerCase();
                return words.every((word) => text.includes(word));
              });
              if (!found.length) return null;
              return (
                <section key={provider.slug}>
                  <h3 className="label">{provider.name}</h3>
                  {found.slice(0, SHOWN).map((model) => (
                    <Button
                      key={model}
                      active={model === now && (current ? true : provider.current)}
                      disabled={busy}
                      onClick={() => void choose({ provider: provider.slug, model }, false)}
                    >
                      {model}
                    </Button>
                  ))}
                  {found.length > SHOWN && (
                    <span className="caption">
                      {found.length - SHOWN} more. Search to narrow them down.
                    </span>
                  )}
                </section>
              );
            })}
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** In a chat's header: the model it is using, and the way to change it. */
export function ChatModel({
  id,
  profile,
  model,
  openRequest = 0,
}: {
  id: string;
  profile: string;
  model: string;
  /** Each new value opens the picker, for the /model command. */
  openRequest?: number;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (openRequest) setOpen(true);
  }, [openRequest]);
  const [picked, setPicked] = useState("");
  const shown = picked || model;
  return (
    <>
      <Button size="sm" title="Change this chat's model" onClick={() => setOpen(true)}>
        <span className="mono truncate">{shown || "Model"}</span>
      </Button>
      {open && (
        <PickerDialog
          title="Model for this chat"
          profile={profile}
          current={shown}
          onClose={() => setOpen(false)}
          apply={async (pick, confirm) => {
            const result = await unwrap(
              api.PUT("/api/chats/{chat_id}/model", {
                params: { path: { chat_id: id } },
                body: { profile, ...pick, confirm },
              }),
            );
            if (result.applied) setPicked(pick.model);
            return result;
          }}
        />
      )}
    </>
  );
}

/** In Settings: the model new chats start with, for each Hermes profile. */
export function DefaultModel() {
  const [profile, setProfile] = useState("default");
  const [open, setOpen] = useState(false);
  const options = useOptions(profile);
  const data = options.data;
  return (
    <Panel
      title="Default model"
      className="span-all"
      actions={
        <Button disabled={!data} onClick={() => setOpen(true)}>
          Change
        </Button>
      }
    >
      {options.error && (
        <ErrorState title="Models are unavailable." onRetry={options.reload}>
          {options.error}
        </ErrorState>
      )}
      {!data && !options.error && <Skeleton />}
      {data && (
        <div className="stack">
          {data.profiles && data.profiles.length > 1 && (
            <label className="field">
              Hermes profile
              <select value={profile} onChange={(e) => setProfile(e.target.value)}>
                {data.profiles.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
          )}
          <p>
            <span className="mono">{data.model || "not set"}</span>{" "}
            <span className="caption">{data.provider}</span>
          </p>
          <span className="caption">
            New chats start with this. It is saved in Hermes, so it applies there too.
          </span>
        </div>
      )}
      {open && (
        <PickerDialog
          title="Default model"
          profile={profile}
          onClose={() => setOpen(false)}
          apply={async (pick, confirm) => {
            const result = await unwrap(
              api.PUT("/api/models/default", { body: { profile, ...pick, confirm } }),
            );
            if (result.applied) options.reload();
            return result;
          }}
        />
      )}
    </Panel>
  );
}
