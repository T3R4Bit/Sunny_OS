"""What every notification channel does."""

from __future__ import annotations

import abc
from dataclasses import dataclass

import httpx

from ..adapters import SourceError, Unconfigured


@dataclass(frozen=True)
class Message:
    title: str
    body: str
    tier: str
    #: 1 (quiet) to 5 (most urgent). A channel without priorities ignores it.
    priority: int = 3


class SendError(SourceError):
    """A message was not delivered. ``retry`` is set only when it surely did not arrive."""

    def __init__(self, text: str, *, retry: bool = False) -> None:
        super().__init__(text)
        self.retry = retry


class NotificationAdapter(abc.ABC):
    id: str
    name: str
    mode: str = "real"

    @abc.abstractmethod
    async def send(self, message: Message) -> None:
        """Deliver one message, or raise ``SendError``."""

    @abc.abstractmethod
    async def check(self) -> None:
        """Prove the channel answers, without sending anything."""


class UnconfiguredChannel(NotificationAdapter):
    mode = "unconfigured"

    def __init__(self, channel_id: str, name: str, missing: str) -> None:
        self.id = channel_id
        self.name = name
        self.missing = missing

    async def send(self, message: Message) -> None:
        raise Unconfigured(self.missing)

    async def check(self) -> None:
        raise Unconfigured(self.missing)


class HttpChannel(NotificationAdapter):
    """Shared request handling. Errors never quote an address: it can be the credential."""

    def __init__(self, http: httpx.AsyncClient | None = None) -> None:
        self.http = http

    async def request(self, method: str, url: str, **options) -> httpx.Response:
        client = self.http or httpx.AsyncClient(timeout=10)
        try:
            response = await client.request(method, url, **options)
        except (httpx.ConnectError, httpx.ConnectTimeout) as error:
            raise SendError(
                f"{self.name} could not be reached: {type(error).__name__}", retry=True
            ) from None
        except (httpx.HTTPError, httpx.InvalidURL) as error:
            # The request may have arrived, so sending it again could deliver it twice.
            raise SendError(f"{self.name} request failed: {type(error).__name__}") from None
        finally:
            if self.http is None:
                await client.aclose()
        if not response.is_success:
            code = response.status_code
            raise SendError(f"{self.name} answered HTTP {code}", retry=code == 429 or code >= 500)
        return response
