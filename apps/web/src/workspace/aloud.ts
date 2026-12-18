/**
 * Reading a chat's next reply out while it is written. It listens to the chat itself, so it goes on
 * when you open another page.
 */
import type { ApprovalItem, WidgetData } from "@sunny-os/api";
import { store, watchChat } from "../lib/core";
import { startReading } from "../lib/speech";

/** What the voice is busy with while it reads this chat's reply. */
export const chatReading = (id: string) => `chat:${id}`;

/** What waits for the owner in this chat, and how it is said: they may not be looking. */
function waiting(chat: string): [id: string, line: string][] {
  const { questions, approvals } = store.get().widgets;
  const asked = (questions?.data as WidgetData["questions"] | null | undefined)?.pending ?? [];
  const held = (approvals?.data as { pending: ApprovalItem[] } | null | undefined)?.pending ?? [];
  return [
    ...asked
      .filter((q) => q.session_id === chat)
      .map((q): [string, string] => {
        const choices = (q.choices ?? []).map((choice) => `\n- ${choice}`).join("");
        return [`question:${q.id}`, choices ? `${q.question}\n${choices}` : q.question];
      }),
    ...held
      .filter((a) => a.session_id === chat)
      .map((a): [string, string] => [
        `approval:${a.id}`,
        "I need your approval. The command is on screen.",
      ]),
  ];
}

export function readReply(chat: string) {
  const reading = startReading(chatReading(chat));
  // What was already waiting has been seen.
  const told = new Set(waiting(chat).map(([id]) => id));
  const stopAsking = store.subscribe(() => {
    for (const [id, line] of waiting(chat)) {
      if (told.has(id)) continue;
      told.add(id);
      reading.say(line);
    }
  });
  let text = "";
  const stopWatching = watchChat(chat, (delta) => {
    if (delta.kind === "start") return;
    if (delta.kind === "delta") {
      text += delta.text ?? "";
      reading.write(text);
    } else if (delta.kind === "tool") reading.flush();
    else {
      stopWatching();
      if (delta.kind === "error") reading.say("The turn failed. The details are on screen.");
      reading.end(text || (delta.kind === "error" ? "" : (delta.text ?? "")));
    }
  });
  void reading.finished.then(() => {
    stopWatching();
    stopAsking();
  });
}
