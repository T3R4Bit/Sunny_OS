/** How Sunny sounds, which is the same everywhere, and when this device reads replies aloud. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { Button, Empty, ErrorState, Panel, Segmented, Skeleton } from "@sunny-os/ui";
import { useState } from "react";
import { api, notify, report, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import {
  type ReadWhen,
  setReadWhen,
  setVoiceInfo,
  toggleReading,
  useReadWhen,
  useSpeaking,
  useVoiceInfo,
} from "../lib/speech";
import { describeVoice, groupVoices, parseMix, writeMix } from "./voices";

const SAMPLE = "Three events today. The first is at 09:30. Rain after 15:00.";
const TRIAL = "voice:trial";

function VoiceOptions({ ids }: { ids: string[] }) {
  return groupVoices(ids).map(({ group, voices }) => (
    <optgroup key={group} label={group}>
      {voices.map((id) => (
        <option key={id} value={id}>
          {describeVoice(id).name}
        </option>
      ))}
    </optgroup>
  ));
}

function Sound({ info }: { info: Schemas["VoiceInfo"] }) {
  const listed = useResource(() => unwrap(api.GET("/api/voice/voices")), "voices");
  const [mix, setMix] = useState(() => parseMix(info.voice));
  const [speed, setSpeed] = useState(info.speed);
  const [saving, setSaving] = useState(false);
  const trying = useSpeaking((s) => s.key === TRIAL);
  if (listed.error) {
    return (
      <ErrorState title="Could not list the voices." onRetry={listed.reload}>
        {listed.error}
      </ErrorState>
    );
  }
  if (!listed.data) return <Skeleton lines={4} />;
  // The voice in use stays in the list, even if the server no longer names it.
  const ids = [...new Set([...listed.data.voices, mix.main])];
  const voice = writeMix(mix);
  // Compared as read, so a mix written by hand does not look changed before it is.
  const changed = voice !== writeMix(parseMix(info.voice)) || speed !== info.speed;

  const save = async () => {
    setSaving(true);
    try {
      setVoiceInfo(await unwrap(api.PUT("/api/voice", { body: { voice, speed } })));
      notify("Sunny has a new voice, on every device.");
    } catch (error) {
      report(error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="voice-fields">
        <label className="field">
          Voice
          <select value={mix.main} onChange={(e) => setMix({ ...mix, main: e.target.value })}>
            <VoiceOptions ids={ids} />
          </select>
        </label>
        <label className="field">
          Mixed with
          <select value={mix.other} onChange={(e) => setMix({ ...mix, other: e.target.value })}>
            <option value="">Nothing</option>
            <VoiceOptions ids={ids.filter((id) => id !== mix.main)} />
          </select>
        </label>
        {mix.other && (
          <label className="field">
            <span>
              How much of it <span className="mono faint">{mix.share}%</span>
            </span>
            <input
              type="range"
              min={5}
              max={95}
              step={5}
              value={mix.share}
              onChange={(e) => setMix({ ...mix, share: Number(e.target.value) })}
            />
          </label>
        )}
        <label className="field">
          <span>
            Speed <span className="mono faint">{speed.toFixed(2)}×</span>
          </span>
          <input
            type="range"
            min={0.7}
            max={1.5}
            step={0.05}
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
          />
        </label>
      </div>
      <div className="row wrap">
        <Button onClick={() => toggleReading(TRIAL, SAMPLE, { voice, speed })}>
          {trying ? "Stop" : "Hear it"}
        </Button>
        <Button type="submit" tone="primary" busy={saving} disabled={!changed}>
          Save
        </Button>
        <span className="caption">A mix of two gives Sunny a voice of its own.</span>
      </div>
    </form>
  );
}

const WHEN: { value: ReadWhen; label: string; note: string }[] = [
  { value: "never", label: "Never", note: "Replies stay silent until you press Listen." },
  {
    value: "spoken",
    label: "When I speak",
    note: "A message you dictate gets a spoken reply. A typed one does not.",
  },
  {
    value: "always",
    label: "Always",
    note: "Every reply to a message sent from here is read out.",
  },
];

export function VoicePanel() {
  const allowed = useScope("chat");
  const { info, speaks, hears } = useVoiceInfo();
  const when = useReadWhen();
  if (!allowed) return <Empty>This device cannot use the voice: it lacks the chat scope.</Empty>;
  if (!info) {
    return (
      <Panel title="Sunny's voice">
        <Skeleton lines={4} />
      </Panel>
    );
  }
  if (!speaks) {
    return (
      <Panel title="Sunny's voice">
        <Empty>
          Sunny cannot speak yet. {info.detail ? `${info.detail.replace(/\.$/, "")}. ` : ""}
          Setting up the speech server is described in deploy/speech.md.
        </Empty>
      </Panel>
    );
  }
  return (
    <>
      <Panel title="Sunny's voice">
        <Sound key={`${info.voice}:${info.speed}`} info={info} />
      </Panel>
      <Panel title="Read replies aloud on this device">
        <div className="stack">
          <Segmented<ReadWhen>
            label="Read replies aloud"
            value={when}
            options={WHEN}
            onChange={setReadWhen}
          />
          <p className="caption">
            {WHEN.find((option) => option.value === when)!.note}
            {!hears && " Dictation is not set up yet: it needs speech to text."}
          </p>
        </div>
      </Panel>
    </>
  );
}
