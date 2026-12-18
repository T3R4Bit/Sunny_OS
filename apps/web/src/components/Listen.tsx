/** Hearing something, and stopping what is being said. */
import { Button } from "@sunny-os/ui";
import { stopSpeaking, toggleReading, unlock, useSpeaking } from "../lib/speech";

/** Reads a text out, or stops it. `id` tells it apart from everything else that can be read. */
export function Listen({ id, text, label }: { id: string; text: string; label: string }) {
  const on = useSpeaking((s) => s.key === id);
  return (
    <Button
      tone="ghost"
      size="sm"
      className="listen"
      active={on}
      aria-label={on ? "Stop reading" : label}
      onClick={() => toggleReading(id, text)}
    >
      {on ? "Stop" : "Listen"}
    </Button>
  );
}

/** Stops the voice from wherever you are, or starts it when the browser wants a press first. */
export function VoiceControl() {
  const on = useSpeaking((s) => s.key !== null);
  const blocked = useSpeaking((s) => s.blocked);
  if (!on) return null;
  return (
    <>
      {blocked && (
        <Button tone="primary" size="sm" onClick={unlock}>
          Hear Sunny
        </Button>
      )}
      <Button size="sm" onClick={stopSpeaking}>
        {blocked ? "Not now" : "Stop voice"}
      </Button>
    </>
  );
}
