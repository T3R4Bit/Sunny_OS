/** What a reply made, opened beside the conversation: code, a table, a tool's or subagent's output. */
import { unwrap } from "@sunny-os/api";
import { Button, Empty, ErrorState, Keys, Skeleton, Tag } from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { useState } from "react";
import { api, confirmLink, report } from "../lib/core";
import { useResource } from "../lib/hooks";
import { type Artifact, fenced } from "./model";

const KIND: Record<Artifact["kind"], string> = {
  code: "code",
  table: "table",
  tool: "tool output",
  output: "subagent output",
};

function SubagentOutput({ id }: { id: string }) {
  const output = useResource(
    () =>
      unwrap(
        api.GET("/api/subagents/{subagent_id}/output", { params: { path: { subagent_id: id } } }),
      ),
    `output:${id}`,
  );
  if (output.error) {
    return (
      <ErrorState title="Could not read the output." onRetry={output.reload}>
        {output.error}
      </ErrorState>
    );
  }
  if (!output.data) return <Skeleton lines={12} />;
  if (!output.data.available) return <Empty>No output yet.</Empty>;
  return (
    <>
      {output.data.truncated && <p className="caption">Showing the end only.</p>}
      <Markdown text={output.data.text} onLink={confirmLink} />
    </>
  );
}

export function ArtifactPane({ artifact, onClose }: { artifact: Artifact; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <aside className="artifact enter-side" aria-label={`${artifact.title}, beside the chat`}>
      <header className="pane-head">
        <span className="mono truncate grow strong">{artifact.title}</span>
        <Tag>{KIND[artifact.kind]}</Tag>
        {artifact.kind !== "output" && (
          <Button
            tone="ghost"
            size="sm"
            onClick={() =>
              void navigator.clipboard.writeText(artifact.text).then(
                () => setCopied(true),
                () => report(new Error("Could not copy. Select the text and copy it by hand.")),
              )
            }
          >
            {copied ? "Copied" : "Copy"}
          </Button>
        )}
        <Button tone="ghost" size="sm" onClick={onClose}>
          Close <Keys keys={["Esc"]} />
        </Button>
      </header>
      <div className="pane-body" key={artifact.id}>
        {artifact.kind === "output" && artifact.subagent ? (
          <SubagentOutput id={artifact.subagent} />
        ) : (
          // Agent output, so through the Markdown component like the rest of the chat.
          <Markdown
            text={artifact.kind === "table" ? artifact.text : fenced(artifact.text, artifact.lang)}
            onLink={confirmLink}
          />
        )}
      </div>
    </aside>
  );
}
