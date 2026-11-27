"""Research fetching: allowlisted HTTPS hosts only, with a hard cap per job."""

from __future__ import annotations

import re
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

import httpx

MAX_BYTES = 500_000
MAX_REDIRECTS = 3


class FetchRefused(Exception):
    pass


class _Text(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []
        self._skip = 0

    def handle_starttag(self, tag: str, attrs: object) -> None:
        if tag in ("script", "style"):
            self._skip += 1

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style") and self._skip:
            self._skip -= 1

    def handle_data(self, data: str) -> None:
        if not self._skip:
            self.parts.append(data)


def strip_html(body: str) -> str:
    parser = _Text()
    parser.feed(body)
    return re.sub(r"\s+", " ", " ".join(parser.parts)).strip()


class Fetcher:
    def __init__(
        self, allowlist: list[str], cap: int, http: httpx.AsyncClient | None = None
    ) -> None:
        self.allowlist = allowlist
        self.cap = cap
        self.used = 0
        self.http = http

    def allowed(self, url: str) -> bool:
        parts = urlsplit(url)
        host = (parts.hostname or "").lower()
        return parts.scheme == "https" and any(
            host == entry or host.endswith("." + entry) for entry in self.allowlist
        )

    async def fetch(self, url: str) -> str:
        client = self.http or httpx.AsyncClient(timeout=15, follow_redirects=False)
        try:
            for _ in range(MAX_REDIRECTS + 1):
                if not self.allowed(url):
                    raise FetchRefused("host is not on the research allowlist")
                if self.used >= self.cap:
                    raise FetchRefused("fetch cap reached")
                self.used += 1
                async with client.stream("GET", url) as response:
                    if response.is_redirect:
                        url = urljoin(url, response.headers.get("location", ""))
                        continue
                    response.raise_for_status()
                    body = b""
                    async for chunk in response.aiter_bytes():
                        body += chunk
                        if len(body) >= MAX_BYTES:
                            break
                return strip_html(body[:MAX_BYTES].decode("utf-8", "replace"))
            raise FetchRefused("too many redirects")
        finally:
            if self.http is None:
                await client.aclose()
