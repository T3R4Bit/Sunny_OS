"""Turns one raw message into plain facts and text. No model is involved."""

from __future__ import annotations

import hashlib
import re
import unicodedata
from dataclasses import dataclass
from email import message_from_bytes, policy
from email.message import EmailMessage
from email.utils import parseaddr, parsedate_to_datetime
from html.parser import HTMLParser
from urllib.parse import urlsplit

TEXT_LIMIT = 8_000
RAW_LIMIT = 2_000_000
HEADER_LIMIT = 300
LIST_LIMIT = 10

VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "wbr"}
BLOCK = {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "table", "ul", "ol"}
#: Ways an inline style hides text. Hiding done by a style sheet is not detected.
HIDDEN_STYLE = re.compile(
    r"display:none|visibility:hidden|font-size:0(?![.\d]*[1-9])|opacity:0(?![.\d]*[1-9])"
    r"|max-height:0(?![.\d]*[1-9])"
)


@dataclass(frozen=True)
class Prepared:
    message_id: str
    sender_name: str
    sender_address: str
    subject: str
    #: ISO date and time from the headers, or empty.
    sent_at: str
    text: str
    link_hosts: list[str]
    attachments: list[str]
    #: For example {"spf": "pass", "dmarc": "fail"}, as the receiving provider recorded it.
    auth: dict[str, str]


def clean(text: str) -> str:
    """Drops control and invisible formatting characters."""
    return "".join(
        c for c in text if c in "\n\t" or unicodedata.category(c) not in ("Cc", "Cf", "Co", "Cn")
    )


def _line(text: str) -> str:
    return " ".join(clean(text).split())[:HEADER_LIMIT]


class _Visible(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []
        self.hosts: list[str] = []
        #: Open tags, each marked with whether it hides what is inside.
        self.open: list[tuple[str, bool]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        found = dict(attrs)
        if tag == "a" and (host := urlsplit(found.get("href") or "").hostname):
            self.hosts.append(host.lower())
        if tag in BLOCK:
            self.parts.append("\n")
        if tag in VOID:
            return
        style = re.sub(r"\s+", "", (found.get("style") or "").lower())
        hides = (
            tag in ("script", "style", "head", "title", "template", "noscript")
            or "hidden" in found
            or found.get("aria-hidden") == "true"
            or bool(HIDDEN_STYLE.search(style))
        )
        self.open.append((tag, hides))

    def handle_endtag(self, tag: str) -> None:
        for index in range(len(self.open) - 1, -1, -1):
            if self.open[index][0] == tag:
                del self.open[index:]
                return

    def handle_data(self, data: str) -> None:
        if not any(hides for _, hides in self.open):
            self.parts.append(data)


def _body(message: EmailMessage) -> tuple[str, list[str]]:
    # The part a person is shown: HTML when there is any, else the plain text.
    part = message.get_body(preferencelist=("html", "plain"))
    if part is None:
        return "", []
    try:
        content = part.get_content()
    except (LookupError, ValueError, KeyError):
        return "", []
    if not isinstance(content, str):
        return "", []
    if part.get_content_subtype() != "html":
        return content, []
    parser = _Visible()
    parser.feed(content)
    return " ".join(parser.parts), parser.hosts


def prepare(raw: bytes) -> Prepared:
    message = message_from_bytes(raw[:RAW_LIMIT], policy=policy.default)
    assert isinstance(message, EmailMessage)

    def header(name: str) -> str:
        try:
            return str(message.get(name, ""))
        except (ValueError, IndexError, AttributeError):
            return ""

    name, sender = parseaddr(header("From"))
    try:
        sent_at = parsedate_to_datetime(header("Date")).isoformat()
    except (TypeError, ValueError):
        sent_at = ""
    text, hosts = _body(message)
    text = clean(text.replace("\r", ""))
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n", text).strip()[:TEXT_LIMIT]
    attachments = [
        _line(f"{part.get_filename() or 'unnamed'} ({part.get_content_type()})")
        for part in message.iter_attachments()
    ]
    # Only the first such header: it is the one the receiving provider added.
    results = header("Authentication-Results").lower()
    auth = dict(re.findall(r"\b(spf|dkim|dmarc)=([a-z]+)", results))
    return Prepared(
        message_id=_line(header("Message-ID")) or "sha256-" + hashlib.sha256(raw).hexdigest(),
        sender_name=_line(name),
        sender_address=_line(sender).lower(),
        subject=_line(header("Subject")),
        sent_at=sent_at,
        text=text,
        link_hosts=sorted(set(hosts))[:LIST_LIMIT],
        attachments=attachments[:LIST_LIMIT],
        auth=auth,
    )
