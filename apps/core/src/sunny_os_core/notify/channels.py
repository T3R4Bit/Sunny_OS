"""ntfy, Discord, the fixture, and the Home Assistant interface that is not built yet.

ntfy: https://docs.ntfy.sh/publish/#publish-as-json and the /v1/health endpoint.
Discord: https://discord.com/developers/docs/resources/webhook (execute and get).
Neither has been tried against a live service.
"""

from __future__ import annotations

import abc

import httpx

from ..config import Settings
from .base import HttpChannel, Message, NotificationAdapter, SendError, UnconfiguredChannel

DISCORD_LIMIT = 2000
NTFY_LIMIT = 4000


class NtfyChannel(HttpChannel):
    id = "ntfy"
    name = "ntfy"

    def __init__(
        self, url: str, topic: str, token: str = "", http: httpx.AsyncClient | None = None
    ) -> None:
        super().__init__(http)
        self.url = url.rstrip("/")
        self.topic = topic
        self.headers = {"Authorization": f"Bearer {token}"} if token else {}

    async def send(self, message: Message) -> None:
        # Publishing as JSON keeps titles outside latin-1 intact, which headers cannot.
        await self.request(
            "POST",
            self.url,
            headers=self.headers,
            json={
                "topic": self.topic,
                "title": message.title,
                "message": message.body[:NTFY_LIMIT],
                "priority": message.priority,
            },
        )

    async def check(self) -> None:
        response = await self.request("GET", f"{self.url}/v1/health", headers=self.headers)
        try:
            healthy = response.json().get("healthy")
        except (ValueError, AttributeError):
            healthy = None
        if healthy is not True:
            raise SendError("ntfy did not report itself healthy")


class DiscordChannel(HttpChannel):
    id = "discord"
    name = "Discord"

    def __init__(self, webhook: str, http: httpx.AsyncClient | None = None) -> None:
        super().__init__(http)
        self.webhook = webhook

    async def send(self, message: Message) -> None:
        text = f"**{message.title}**\n{message.body}"
        await self.request(
            "POST",
            self.webhook,
            # Text from agents must not be able to ping anyone.
            json={"content": text[:DISCORD_LIMIT], "allowed_mentions": {"parse": []}},
        )

    async def check(self) -> None:
        # Reading the webhook posts nothing. The answer holds its token, so it is dropped.
        await self.request("GET", self.webhook)


class WakeChannel(NotificationAdapter):
    """Home Assistant Companion critical alerts, which bypass silent and Do Not Disturb.

    Reserved for the wake tier. Not implemented: an implementation provides ``send`` and
    ``check``, and ``build_channels`` returns it in place of the unconfigured stand-in.
    """

    id = "homeassistant"
    name = "Home Assistant critical"

    @abc.abstractmethod
    async def send(self, message: Message) -> None: ...

    @abc.abstractmethod
    async def check(self) -> None: ...


class FixtureChannel(NotificationAdapter):
    """Keeps messages in memory. Nothing leaves the machine."""

    mode = "fixture"

    def __init__(self, channel_id: str, name: str) -> None:
        self.id = channel_id
        self.name = name
        self.sent: list[Message] = []

    async def send(self, message: Message) -> None:
        self.sent.append(message)
        del self.sent[:-100]

    async def check(self) -> None:
        return None


def build_channels(settings: Settings) -> dict[str, NotificationAdapter]:
    wake = UnconfiguredChannel(
        WakeChannel.id, WakeChannel.name, "Home Assistant critical alerts are not built yet"
    )
    if settings.fixtures:
        return {
            "discord": FixtureChannel("discord", "Discord"),
            "ntfy": FixtureChannel("ntfy", "ntfy"),
            "homeassistant": wake,
        }
    webhook = settings.discord_webhook.get_secret_value()
    topic = settings.ntfy_topic.get_secret_value()
    token = settings.ntfy_token.get_secret_value()
    return {
        "discord": DiscordChannel(webhook)
        if webhook
        else UnconfiguredChannel("discord", "Discord", "Set SUNNY_OS_DISCORD_WEBHOOK_URL"),
        "ntfy": NtfyChannel(settings.ntfy_url, topic, token)
        if settings.ntfy_url and topic
        else UnconfiguredChannel("ntfy", "ntfy", "Set SUNNY_OS_NTFY_URL and SUNNY_OS_NTFY_TOPIC"),
        "homeassistant": wake,
    }
