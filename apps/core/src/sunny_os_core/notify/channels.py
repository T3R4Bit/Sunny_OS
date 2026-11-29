"""ntfy, Discord, Home Assistant and the fixture.

ntfy: https://docs.ntfy.sh/publish/#publish-as-json and the /v1/health endpoint.
Discord: https://discord.com/developers/docs/resources/webhook (execute and get).
Home Assistant: POST /api/services/notify/<action> and GET /api/services, with the payloads from
https://companion.home-assistant.io/docs/notifications/critical-notifications
None has been tried against a live service.
"""

from __future__ import annotations

import re

import httpx

from ..config import Settings
from .base import HttpChannel, Message, NotificationAdapter, SendError, UnconfiguredChannel

DISCORD_LIMIT = 2000
NTFY_LIMIT = 4000
HOMEASSISTANT_LIMIT = 4000
#: The priority that breaks through silent and Do Not Disturb: alarms and the wake tier.
CRITICAL = 5
#: Message texts the companion apps obey as instructions instead of showing.
#: https://companion.home-assistant.io/docs/notifications/notification-commands
APP_COMMANDS = re.compile(
    r"\s*(command_|kiosk_|(clear_notification|clear_badge|delete_alert|remove_channel|"
    r"request_location_update|update_complications|update_widgets|update_complete|tts)\s*$)",
    re.IGNORECASE,
)
ACTION_NAME = re.compile(r"[a-z0-9_]+")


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


class HomeAssistantChannel(HttpChannel):
    """Pushes to the Home Assistant companion app through one of its notify actions."""

    id = "homeassistant"
    name = "Home Assistant"

    def __init__(
        self, url: str, token: str, action: str, http: httpx.AsyncClient | None = None
    ) -> None:
        super().__init__(http)
        self.url = url.rstrip("/")
        self.headers = {"Authorization": f"Bearer {token}"}
        self.action = action

    async def send(self, message: Message) -> None:
        text = message.body[:HOMEASSISTANT_LIMIT]
        # Text from agents must not be able to operate the phone.
        if APP_COMMANDS.match(text):
            text = f"Message: {text}"
        body: dict = {"title": message.title, "message": text}
        # Android reads ttl, priority and channel; iOS reads push. Each ignores the rest.
        if message.priority >= CRITICAL:
            body["data"] = {
                "ttl": 0,
                "priority": "high",
                "channel": "alarm_stream",
                "push": {"sound": {"name": "default", "critical": 1, "volume": 1.0}},
            }
        elif message.priority == CRITICAL - 1:
            body["data"] = {"ttl": 0, "priority": "high"}
        await self.request(
            "POST",
            f"{self.url}/api/services/notify/{self.action}",
            headers=self.headers,
            json=body,
        )

    async def check(self) -> None:
        # Listing the actions sends nothing and proves both the token and the action name.
        response = await self.request("GET", f"{self.url}/api/services", headers=self.headers)
        try:
            actions = next(d["services"] for d in response.json() if d["domain"] == "notify")
            found = self.action in actions
        except (ValueError, KeyError, TypeError, StopIteration):
            raise SendError("Home Assistant did not list any notify actions") from None
        if not found:
            raise SendError("Home Assistant has no notify action with that name")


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
    if settings.fixtures:
        return {
            "discord": FixtureChannel("discord", "Discord"),
            "ntfy": FixtureChannel("ntfy", "ntfy"),
            "homeassistant": FixtureChannel("homeassistant", "Home Assistant"),
        }
    webhook = settings.discord_webhook.get_secret_value()
    topic = settings.ntfy_topic.get_secret_value()
    token = settings.ntfy_token.get_secret_value()
    home_token = settings.homeassistant_token.get_secret_value()
    # Home Assistant shows the action as notify.mobile_app_x; either spelling is accepted.
    action = settings.homeassistant_notify.strip().removeprefix("notify.")
    return {
        "discord": DiscordChannel(webhook)
        if webhook
        else UnconfiguredChannel("discord", "Discord", "Set SUNNY_OS_DISCORD_WEBHOOK_URL"),
        "ntfy": NtfyChannel(settings.ntfy_url, topic, token)
        if settings.ntfy_url and topic
        else UnconfiguredChannel("ntfy", "ntfy", "Set SUNNY_OS_NTFY_URL and SUNNY_OS_NTFY_TOPIC"),
        "homeassistant": HomeAssistantChannel(settings.homeassistant_url, home_token, action)
        if settings.homeassistant_url and home_token and ACTION_NAME.fullmatch(action)
        else UnconfiguredChannel(
            "homeassistant",
            "Home Assistant",
            "Set SUNNY_OS_HOMEASSISTANT_URL, SUNNY_OS_HOMEASSISTANT_TOKEN and "
            "SUNNY_OS_HOMEASSISTANT_NOTIFY",
        ),
    }
