"""Logging with amounts and credentials redacted."""

from __future__ import annotations

import logging
import re

_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"sos_[A-Za-z0-9_\-]+"), "sos_[redacted]"),
    (re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._\-]+"), r"\1[redacted]"),
    (
        re.compile(r"(?i)([?&](?:token|appid|key|secret|password)=)[^&\s\"']+"),
        r"\1[redacted]",
    ),
    (
        re.compile(r"(?i)(\"?(?:token|password|api_key|secret)\"?\s*[:=]\s*)\"?[^\s,\"'}]+"),
        r"\1[redacted]",
    ),
    (re.compile(r"[-+]?\$\s?\d[\d,]*(?:\.\d+)?"), "$[amount]"),
    (
        re.compile(r"(?i)(\"?(?:amount|balance|pnl|price|total_cost)\"?\s*[:=]\s*)-?\d[\d.]*"),
        r"\1[amount]",
    ),
    (re.compile(r"(?i)(calendar/ical/)[^\s\"']+"), r"\1[redacted]"),
    (re.compile(r"(?i)(api/webhooks/)[^\s\"']+"), r"\1[redacted]"),
]


def redact(text: str) -> str:
    for pattern, replacement in _PATTERNS:
        text = pattern.sub(replacement, text)
    return text


class RedactingFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        return redact(super().format(record))


def setup_logging(level: int = logging.INFO) -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(RedactingFormatter("%(asctime)s %(levelname)s %(name)s %(message)s"))
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        logger = logging.getLogger(name)
        logger.handlers.clear()
        logger.propagate = True
    # Request lines can carry query-string secrets of upstream APIs.
    logging.getLogger("httpx").setLevel(logging.WARNING)
