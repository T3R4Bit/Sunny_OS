/**
 * Speaking a message: the browser records, core's speech to text writes it out, and the text lands
 * in the composer to read before sending. Nothing is kept; core passes the recording on. Sunny
 * falls silent meanwhile, so the recording holds only you.
 */
import { unwrap } from "@sunny-os/api";
import { useEffect, useRef, useState } from "react";
import { toBase64 } from "../lib/base64";
import { api, report } from "../lib/core";
import { stopSpeaking } from "../lib/speech";

/** The first of these the browser can record, all of which core accepts. */
const TYPES = ["audio/webm", "audio/ogg", "audio/mp4"];

export function useVoice(onHeard: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const heard = useRef(onHeard);
  heard.current = onHeard;
  const supported =
    typeof window !== "undefined" &&
    "MediaRecorder" in window &&
    !!navigator.mediaDevices?.getUserMedia;

  // Leaving the page stops the microphone.
  useEffect(() => () => recorder.current?.stop(), []);

  const start = async () => {
    stopSpeaking();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const next = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    next.ondataavailable = (event) => chunks.push(event.data);
    next.onstop = async () => {
      for (const track of stream.getTracks()) track.stop();
      setListening(false);
      recorder.current = null;
      const kind = (next.mimeType || type || "audio/webm").split(";")[0]!;
      const audio = new Blob(chunks, { type: kind });
      if (!audio.size) return;
      setBusy(true);
      try {
        const { text } = await unwrap(
          api.POST("/api/voice/transcribe", {
            body: { type: kind, data: await toBase64(audio) },
          }),
        );
        if (text.trim()) heard.current(text.trim());
      } catch (error) {
        report(error);
      } finally {
        setBusy(false);
      }
    };
    recorder.current = next;
    next.start();
    setListening(true);
  };

  const stop = () => recorder.current?.stop();

  return { supported, listening, busy, start, stop };
}
