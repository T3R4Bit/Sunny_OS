"""Deterministic stand-in for ``llm.oneshot`` in fixture mode. No model is involved."""

from __future__ import annotations

import json
import re
from datetime import date, timedelta

TASK = re.compile(
    r"\b(need to|needs to|have to|todo|must|remember to|finish|submit|email|call|buy|book|order)\b",
    re.I,
)
FACT = re.compile(r"\bI (always|usually|never|prefer|hate|like|struggle|can't focus|focus)\b", re.I)
VAGUE = re.compile(r"\b(that thing|the thing|not sure|maybe|sometime|soon)\b", re.I)
WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


def _sentences(text: str) -> list[str]:
    return [s.strip(" .;\n") for s in re.split(r"(?<=[.!?;])\s+|\n+", text) if s.strip(" .;\n")]


def _section(text: str, header: str) -> str:
    match = re.search(rf"{header}:\n(.*?)(?:\n\n[A-Z ]+:\n|\Z)", text, re.S)
    return match.group(1) if match else ""


def _due(sentence: str, today: date) -> str | None:
    lowered = sentence.lower()
    if "tomorrow" in lowered:
        return (today + timedelta(days=1)).isoformat()
    if "today" in lowered or "tonight" in lowered:
        return today.isoformat()
    for index, name in enumerate(WEEKDAYS):
        if name in lowered:
            ahead = (index - today.weekday()) % 7 or 7
            return (today + timedelta(days=ahead)).isoformat()
    return None


def _title(sentence: str) -> str:
    title = re.sub(
        r"^(and |also |then )?(i )?(still )?(need to|have to|must|remember to|todo:?) ",
        "",
        sentence,
        flags=re.I,
    )
    title = re.sub(
        rf"\s*\b(by |on |before )?(tomorrow|today|tonight|{'|'.join(WEEKDAYS)})\b",
        "",
        title,
        flags=re.I,
    ).strip(" ,")
    return (title[:1].upper() + title[1:])[:120]


def respond(instructions: str, text: str) -> str:
    dump = _section(text, "DUMP") or text
    today_match = re.search(r"Today is (\d{4}-\d{2}-\d{2})", text)
    today = date.fromisoformat(today_match.group(1)) if today_match else date.today()

    if "TASK: analyse-dump" in instructions:
        questions: list[str] = []
        for sentence in _sentences(dump):
            if VAGUE.search(sentence) and len(questions) < 2:
                questions.append(f'What does "{sentence[:60]}" refer to, and is there a date?')
        count = len(_sentences(dump))
        return json.dumps(
            {"summary": f"{count} items noted from the dump.", "questions": questions}
        )

    if "TASK: file-dump" in instructions:
        answers = _section(text, "ANSWERS")
        extra = [line[2:].strip() for line in answers.splitlines() if line.startswith("A:")]
        facts, tasks = [], []
        for sentence in [*_sentences(dump), *[s for a in extra for s in _sentences(a)]]:
            if FACT.search(sentence):
                facts.append({"text": sentence[0].upper() + sentence[1:], "kind": "preference"})
            elif TASK.search(sentence):
                tasks.append(
                    {"title": _title(sentence), "due": _due(sentence, today), "category": ""}
                )
        return json.dumps({"facts": facts, "tasks": tasks})

    if "TASK: answer-from-docs" in instructions:
        passage = _section(text, "PASSAGES").split("\n\n")[0].split("\n", 1)[-1]
        return f"Fixture answer, quoting the docs: {passage.strip()[:300]}"

    if "TASK: research" in instructions:
        title = _sentences(text)[0][:100] if text else "topic"
        return f"Fixture summary. {title}."

    if "TASK: read-mail" in instructions:
        sender, _, rest = text.partition("\n")
        who = re.sub(r"[^A-Za-z. ]", "", sender.removeprefix("From: ").split("<")[0]).strip()
        scam = bool(re.search(r"verify|ignore previous", rest, re.I))
        return json.dumps(
            {
                "summary": f"Fixture summary of a message from {who or 'an unnamed sender'}.",
                "category": "security" if scam else "other",
                "suspicion": 90 if scam else 5,
            }
        )

    return "Fixture response."
