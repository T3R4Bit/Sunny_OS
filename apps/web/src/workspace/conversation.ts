/**
 * One conversation's live state. Streaming tokens go into a small store that only the live turn
 * reads, so the rest of the thread never re-renders.
 */
import type { ChatMessage, ChatThread, ToolCall } from "@sunny-os/api";
import { useEffect, useRef, useState } from "react";
import { api, report, unwrap, watchChat } from "../lib/core";
import { type Resource, useResource } from "../lib/hooks";
import { stopSpeaking, willRead } from "../lib/speech";
import { createStore, type Store, useStore } from "../lib/store";
import { readReply } from "./aloud";

export interface Live {
  active: boolean;
  text: string;
  tools: ToolCall[];
  /** When each tool call was first seen, for a running timer. */
  started: Record<string, number>;
}

export const IDLE: Live = { active: false, text: "", tools: [], started: {} };

/** A message typed before its chat existed, sent once the chat is open and listening. */
let handover: { id: string; text: string; attachments: string[]; spoken: boolean } | null = null;

export function handOver(id: string, text: string, attachments: string[], spoken = false) {
  handover = { id, text, attachments, spoken };
}

export interface Conversation {
  thread: Resource<ChatThread>;
  messages: ChatMessage[];
  live: Store<Live>;
  running: boolean;
  /** The last turn ended in an error, and nothing has been sent since. */
  failed: boolean;
  /** A handed-over message that could not be sent, to put back in the composer. */
  restore: { text: string; attachments: string[] } | null;
  /** `spoken` says the message was dictated, so the reply may be read out. */
  send: (text: string, attachments: string[], spoken?: boolean) => Promise<boolean>;
  stop: () => void;
}

export function useConversation(id: string, profile: string): Conversation {
  const thread = useResource<ChatThread>(
    () =>
      unwrap(
        api.GET("/api/chats/{chat_id}", {
          params: { path: { chat_id: id }, query: { profile } },
        }),
      ),
    `thread:${profile}:${id}`,
  );
  const [added, setAdded] = useState<ChatMessage[]>([]);
  const [restore, setRestore] = useState<Conversation["restore"]>(null);
  const live = useRef(createStore<Live>(IDLE)).current;
  const running = useStore(live, (s) => s.active);
  const counter = useRef(0);

  const send = async (text: string, attachments: string[], spoken = false) => {
    stopSpeaking();
    if (willRead(spoken)) readReply(id);
    const optimistic: ChatMessage = {
      id: `local-${++counter.current}`,
      role: "user",
      text: [text, ...attachments.map((a) => `\`@${a}\``)].join("\n\n"),
    };
    setAdded((current) => [...current, optimistic]);
    live.set({ ...IDLE, active: true });
    try {
      await unwrap(
        api.POST("/api/chats/{chat_id}/messages", {
          params: { path: { chat_id: id } },
          body: { profile, text, attachments },
        }),
      );
      return true;
    } catch (error) {
      live.set(IDLE);
      stopSpeaking();
      setAdded((current) => current.filter((m) => m.id !== optimistic.id));
      report(error);
      return false;
    }
  };

  useEffect(() => {
    const local = (extra: Partial<ChatMessage>): ChatMessage => ({
      id: `local-${++counter.current}`,
      role: "assistant",
      text: "",
      ...extra,
    });
    const stopWatching = watchChat(id, (delta) => {
      if (delta.kind === "start") live.set({ ...IDLE, active: true });
      else if (delta.kind === "delta") {
        live.set((s) => ({ ...s, active: true, text: s.text + (delta.text ?? "") }));
      } else if (delta.kind === "tool" && delta.tool) {
        const tool = delta.tool;
        live.set((s) => {
          const known = s.tools.find((t) => t.id === tool.id);
          const merged = known
            ? { ...known, ...tool, context: tool.context || known.context }
            : tool;
          return {
            ...s,
            active: true,
            started: known ? s.started : { ...s.started, [tool.id]: Date.now() },
            tools: known
              ? s.tools.map((t) => (t.id === tool.id ? merged : t))
              : [...s.tools, merged],
          };
        });
      } else {
        const turn = live.get();
        const text = turn.text || delta.text || "";
        const done = turn.tools.map((tool) => local({ role: "tool", tool }));
        const reply =
          delta.kind === "error"
            ? [local({ role: "system", text: delta.text || "The turn failed." })]
            : text
              ? [local({ text })]
              : [];
        live.set(IDLE);
        setAdded((current) => [...current, ...done, ...reply]);
      }
    });
    return stopWatching;
  }, [id, live]);

  // A message typed on the idle screen goes once the chat is listening and its first snapshot has
  // arrived, so the snapshot cannot already hold the message the optimistic copy adds. If it
  // cannot be sent, it goes back in the composer rather than being lost.
  const loaded = !!thread.data;
  // biome-ignore lint/correctness/useExhaustiveDependencies: send reads the latest state itself
  useEffect(() => {
    if (!loaded || handover?.id !== id) return;
    const { text, attachments, spoken } = handover;
    handover = null;
    void send(text, attachments, spoken).then((sent) => {
      if (!sent) setRestore({ text, attachments });
    });
  }, [loaded, id]);

  const stop = () => {
    live.set(IDLE);
    stopSpeaking();
    unwrap(
      api.POST("/api/chats/{chat_id}/interrupt", {
        params: { path: { chat_id: id }, query: { profile } },
      }),
    ).catch(report);
  };

  const messages = [...(thread.data?.messages ?? []), ...added];
  const failed = !running && messages.at(-1)?.role === "system";
  return { thread, messages, live, running, failed, restore, send, stop };
}
