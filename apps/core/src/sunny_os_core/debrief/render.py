"""Markdown export, Obsidian-compatible."""

from __future__ import annotations

from pathlib import Path

from ..schemas import Debrief

LABEL_WIDTH = 13


def markdown(debrief: Debrief) -> str:
    out = [
        "---",
        f"date: {debrief.day}",
        f"type: {debrief.mode}-debrief",
        f"generated: {debrief.generated_at}",
        "---",
        "",
        "```",
    ]
    for section in debrief.sections:
        label = section.label
        for line in section.lines:
            if line.card:
                mark = {"approved": "[x] ", "dismissed": "[-] ", "open": ""}[line.card.status]
                body = mark + line.card.title
                if line.card.detail and line.card.kind != "report":
                    body += f" - {line.card.detail}"
            else:
                body = line.text
            out.append(f"{label:<{LABEL_WIDTH}}{body}".rstrip())
            label = ""
    out += ["```", ""]
    reports = [
        line.card
        for section in debrief.sections
        for line in section.lines
        if line.card and line.card.kind == "report" and line.card.detail
    ]
    for card in reports:
        # Model output is quoted, so nothing in it can pose as part of the note.
        out += [f"## {card.title}", ""]
        out += [f"> {row}" for row in card.detail.splitlines()]
        out.append("")
    return "\n".join(out)


def export(debrief: Debrief, vault: Path) -> Path:
    folder = vault / "debriefs"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{debrief.day}-{debrief.mode}.md"
    path.write_text(markdown(debrief), encoding="utf-8", newline="\n")
    return path
