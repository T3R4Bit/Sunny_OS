"""Channels against a stand-in transport, and the routing, queueing and limits around them."""

import json

import httpx
import pytest
from sunny_os_core.config import Settings
from sunny_os_core.logging_setup import redact
from sunny_os_core.notify.base import Message, SendError
from sunny_os_core.notify.channels import (
    FixtureChannel,
    HomeAssistantChannel,
    build_channels,
)
from sunny_os_core.notify.service import parse_limits, parse_routes
from sunny_os_core.schemas import AgentEvent, NotifyRoutes

HOOK = "https://hooks.example/api/webhooks/1234/s3cret-hook-token"
MESSAGE = Message("Alarm: café ☕", "Due 7:00 AM", "important", 5)


def transport(status: int = 200, body: object = None, fail: Exception | None = None):
    seen: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if fail:
            raise fail
        return httpx.Response(status, json=body if body is not None else {})

    return seen, httpx.AsyncClient(transport=httpx.MockTransport(handle))


@pytest.mark.parametrize(
    ("status", "fail", "retry"),
    [
        (401, None, False),
        (404, None, False),
        (429, None, True),
        (503, None, True),
        (200, httpx.ConnectError(f"cannot reach {HOOK}"), True),
        # The message may already have arrived, so it is not sent again.
        (200, httpx.ReadTimeout(f"slow {HOOK}"), False),
    ],
)
async def test_errors_never_quote_the_address(status, fail, retry):
    _, http = transport(status, fail=fail)
    with pytest.raises(SendError) as caught:
        await HomeAssistantChannel(HOOK, "tok", "mobile_app_phone", http).send(MESSAGE)
    assert caught.value.retry is retry
    assert "s3cret" not in str(caught.value)
    assert caught.value.__cause__ is None


def test_webhooks_are_redacted_from_logs():
    assert "s3cret" not in redact(f"POST {HOOK} failed")


def test_fixtures_never_build_a_real_channel():
    settings = Settings(
        _env_file=None,
        SUNNY_OS_FIXTURES=True,
        SUNNY_OS_HOMEASSISTANT_URL="http://ha.example:8123",
        SUNNY_OS_HOMEASSISTANT_TOKEN="real-token",
        SUNNY_OS_HOMEASSISTANT_NOTIFY="mobile_app_phone",
    )
    channels = build_channels(settings)
    assert {type(c) for c in channels.values()} == {FixtureChannel}


def test_real_mode_without_settings_is_unconfigured():
    channels = build_channels(Settings(_env_file=None, SUNNY_OS_FIXTURES=False))
    assert {c.mode for c in channels.values()} == {"unconfigured"}


def home(**changes: str) -> Settings:
    values = {
        "SUNNY_OS_HOMEASSISTANT_URL": "http://ha.example:8123",
        "SUNNY_OS_HOMEASSISTANT_TOKEN": "ha-long-lived-token",
        "SUNNY_OS_HOMEASSISTANT_NOTIFY": "notify.mobile_app_phone",
    } | changes
    return Settings(_env_file=None, SUNNY_OS_FIXTURES=False, **values)


def test_home_assistant_needs_all_three_settings_and_a_plain_action_name():
    channel = build_channels(home())["homeassistant"]
    assert isinstance(channel, HomeAssistantChannel)
    assert channel.action == "mobile_app_phone"
    for name in ("URL", "TOKEN", "NOTIFY"):
        built = build_channels(home(**{f"SUNNY_OS_HOMEASSISTANT_{name}": ""}))
        assert built["homeassistant"].mode == "unconfigured"
    odd = build_channels(home(SUNNY_OS_HOMEASSISTANT_NOTIFY="../../config"))
    assert odd["homeassistant"].mode == "unconfigured"


@pytest.mark.parametrize(
    ("priority", "data"),
    [
        (3, None),
        (4, {"ttl": 0, "priority": "high"}),
        (
            5,
            {
                "ttl": 0,
                "priority": "high",
                "channel": "alarm_stream",
                "push": {"sound": {"name": "default", "critical": 1, "volume": 1.0}},
            },
        ),
    ],
)
async def test_home_assistant_calls_the_action_and_only_alarms_are_critical(priority, data):
    seen, http = transport()
    channel = HomeAssistantChannel("http://ha.example:8123/", "tok", "mobile_app_phone", http)
    await channel.send(Message("Title", "Body", "important", priority))
    (request,) = seen
    assert str(request.url) == "http://ha.example:8123/api/services/notify/mobile_app_phone"
    assert request.headers["authorization"] == "Bearer tok"
    expected = {"title": "Title", "message": "Body"}
    assert json.loads(request.content) == (expected | {"data": data} if data else expected)


@pytest.mark.parametrize(
    "body",
    ["command_dnd", "  Command_Launch_App", "clear_notification", "TTS ", "kiosk_reload"],
)
async def test_home_assistant_never_forwards_an_app_command(body):
    seen, http = transport()
    channel = HomeAssistantChannel("http://ha.example", "tok", "mobile_app_phone", http)
    await channel.send(Message("Sunny OS", body, "info"))
    assert json.loads(seen[0].content)["message"].startswith("Message: ")


async def test_home_assistant_check_finds_the_action_without_sending():
    listed = [{"domain": "notify", "services": {"mobile_app_phone": {}}}]
    seen, http = transport(body=listed)
    await HomeAssistantChannel("http://ha.example", "tok", "mobile_app_phone", http).check()
    assert [(r.method, r.url.path) for r in seen] == [("GET", "/api/services")]
    for body, text in ((listed, "no notify action"), ({}, "did not list")):
        _, http = transport(body=body)
        with pytest.raises(SendError, match=text):
            await HomeAssistantChannel("http://ha.example", "tok", "mobile_app_x", http).check()


def test_routes_and_limits_are_read_from_settings():
    routes = parse_routes("info=pager+homeassistant, important=nothing, wake=homeassistant")
    assert routes == {"info": ["homeassistant"], "important": [], "wake": ["homeassistant"]}
    assert parse_limits("homeassistant=2/60, b=0/60, x=a/b, y=1") == {"homeassistant": (2, 60)}


# ── the service ───────────────────────────────────────────────────────────────


@pytest.fixture
def notifier(core):
    core.sleep._listeners.clear()
    return core.notifier


def sent(notifier, channel="homeassistant"):
    return [m.title for m in notifier.channels[channel].sent]


async def test_every_tier_goes_to_home_assistant(notifier):
    notifier.notify("info", "I", "b", "t")
    notifier.notify("important", "P", "b", "t")
    notifier.notify("wake", "W", "b", "t")
    await notifier.deliver_due()
    assert sent(notifier) == ["I", "P", "W"]


async def test_a_tier_can_be_switched_off(notifier):
    notifier.set_routes(NotifyRoutes(info=["homeassistant"], important=[], wake=[]))
    notifier.notify("info", "I", "b", "t")
    notifier.notify("important", "P", "b", "t")
    await notifier.deliver_due()
    assert sent(notifier) == ["I"]
    assert next(d for d in notifier.history() if d.title == "P").status == "off"


def test_saved_routes_forget_a_removed_channel(core, notifier):
    core.db.put(
        "notify.routes",
        {"info": ["pager"], "important": ["pager", "homeassistant"], "wake": ["homeassistant"]},
    )
    assert notifier.routes() == NotifyRoutes(
        info=[], important=["homeassistant"], wake=["homeassistant"]
    )


async def test_sleeping_queues_and_waking_sends(core, notifier, clock):
    core.sleep.toggle("sleeping")
    notifier.notify("important", "Held", "b", "t")
    await notifier.deliver_due()
    assert sent(notifier) == []
    assert notifier.history()[0].status == "queued"
    clock.advance(hours=7)
    core.sleep.toggle("awake")
    await notifier.deliver_due()
    await notifier.deliver_due()
    assert sent(notifier) == ["Held"]


async def test_cant_sleep_is_not_sleeping(core, notifier):
    core.sleep.toggle("cant_sleep")
    notifier.notify("important", "Now", "b", "t")
    await notifier.deliver_due()
    assert sent(notifier) == ["Now"]


async def test_info_over_the_limit_is_dropped_and_important_waits(notifier, clock):
    notifier.limits = {"homeassistant": (2, 600)}
    for n in range(3):
        notifier.notify("info", f"i{n}", "b", "t")
        notifier.notify("important", f"p{n}", "b", "t")
    await notifier.deliver_due()
    assert sent(notifier) == ["i0", "p0"]
    states = {d.title: d.status for d in notifier.history()}
    assert (states["i2"], states["p2"]) == ("rate_limited", "pending")
    # An alarm is never held back by the limit.
    notifier.notify("important", "alarm", "b", "t", exempt_limit=True)
    await notifier.deliver_due()
    assert sent(notifier)[-1] == "alarm"
    clock.advance(minutes=10, seconds=1)
    await notifier.deliver_due()
    assert sent(notifier)[-2:] == ["p1", "p2"]
    assert "i2" not in sent(notifier)


async def test_collapsing_drops_a_repeat_for_five_minutes(notifier, clock):
    for _ in range(3):
        notifier.notify("info", "Same", "b", "t", collapse=True)
    assert len(notifier.history()) == 1
    clock.advance(minutes=5, seconds=1)
    assert notifier.notify("info", "Same", "b", "t", collapse=True)


class Failing(FixtureChannel):
    def __init__(self, errors):
        super().__init__("homeassistant", "Home Assistant")
        self.errors = list(errors)
        self.calls = 0

    async def send(self, message):
        self.calls += 1
        if self.errors:
            raise self.errors.pop(0)
        await super().send(message)


async def test_retries_what_surely_did_not_arrive(notifier, clock):
    channel = notifier.channels["homeassistant"] = Failing([SendError("down", retry=True)] * 2)
    [row] = notifier.notify("important", "R", "b", "t")
    await notifier.deliver_due()
    await notifier.deliver_due()
    assert channel.calls == 1
    clock.advance(minutes=1)
    await notifier.deliver_due()
    clock.advance(minutes=5)
    await notifier.deliver_due()
    [done] = notifier.get([row])
    assert (done.status, done.attempts, channel.calls) == ("sent", 3, 3)


async def test_gives_up_after_three_attempts(notifier, clock):
    channel = notifier.channels["homeassistant"] = Failing([SendError("down", retry=True)] * 9)
    [row] = notifier.notify("important", "R", "b", "t")
    for _ in range(6):
        await notifier.deliver_due()
        clock.advance(minutes=6)
    assert (notifier.get([row])[0].status, channel.calls) == ("failed", 3)


async def test_does_not_repeat_what_may_have_arrived(notifier, clock):
    channel = notifier.channels["homeassistant"] = Failing([SendError("slow")])
    [row] = notifier.notify("important", "R", "b", "t")
    await notifier.deliver_due()
    clock.advance(hours=1)
    await notifier.deliver_due()
    assert (notifier.get([row])[0].status, channel.calls) == ("failed", 1)


async def test_a_retry_waits_for_the_morning(core, notifier, clock):
    notifier.channels["homeassistant"] = Failing([SendError("down", retry=True)])
    [row] = notifier.notify("important", "R", "b", "t")
    await notifier.deliver_due()
    core.sleep.toggle("sleeping")
    clock.advance(minutes=2)
    await notifier.deliver_due()
    assert notifier.get([row])[0].status == "queued"


async def test_a_stop_mid_send_is_not_repeated(core, notifier):
    [row] = notifier.notify("important", "R", "b", "t")
    core.db.run("UPDATE deliveries SET status = 'sending' WHERE id = ?", (row,))
    notifier.recover()
    await notifier.deliver_due()
    [done] = notifier.get([row])
    assert done.status == "failed" and sent(notifier) == []


async def test_history_is_pruned_but_waiting_messages_stay(core, notifier, clock):
    core.sleep.toggle("sleeping")
    notifier.notify("important", "Waiting", "b", "t")
    notifier.set_routes(NotifyRoutes(info=[], important=["homeassistant"], wake=[]))
    notifier.notify("info", "Old", "b", "t")
    clock.advance(days=31)
    notifier.prune()
    assert [d.title for d in notifier.history()] == ["Waiting"]


async def test_agent_events_are_routed_by_tier(core):
    for kind, project in (("approval", "homelab"), ("error", "school")):
        core._on_hermes(
            "agent",
            AgentEvent(
                id=f"e-{kind}",
                ts="2026-11-10T12:00:00-06:00",
                type=kind,
                node=project,
                project=project,
                profile="default",
                action=kind,
            ),
        )
    queued = {(d.tier, d.channel, d.body) for d in core.notifier.history()}
    assert queued == {
        ("important", "homeassistant", "Approval needed: homelab"),
        ("info", "homeassistant", "Agent error in school"),
    }
