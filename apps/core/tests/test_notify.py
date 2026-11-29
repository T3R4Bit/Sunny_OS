"""Channels against a stand-in transport, and the routing, queueing and limits around them."""

import json

import httpx
import pytest
from sunny_os_core.config import Settings
from sunny_os_core.logging_setup import redact
from sunny_os_core.notify.base import Message, SendError
from sunny_os_core.notify.channels import (
    DiscordChannel,
    FixtureChannel,
    NtfyChannel,
    WakeChannel,
    build_channels,
)
from sunny_os_core.notify.service import parse_limits, parse_routes
from sunny_os_core.schemas import AgentEvent, NotifyRoutes

HOOK = "https://discord.com/api/webhooks/1234/s3cret-hook-token"
MESSAGE = Message("Alarm: café ☕", "Due 7:00 AM", "important", 5)


def transport(status: int = 200, body: object = None, fail: Exception | None = None):
    seen: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if fail:
            raise fail
        return httpx.Response(status, json=body if body is not None else {})

    return seen, httpx.AsyncClient(transport=httpx.MockTransport(handle))


async def test_ntfy_publishes_json_with_the_token():
    seen, http = transport()
    await NtfyChannel("https://ntfy.example/", "topic-x", "tk_abc", http).send(MESSAGE)
    [request] = seen
    assert (request.method, str(request.url)) == ("POST", "https://ntfy.example")
    assert request.headers["authorization"] == "Bearer tk_abc"
    assert json.loads(request.content) == {
        "topic": "topic-x",
        "title": "Alarm: café ☕",
        "message": "Due 7:00 AM",
        "priority": 5,
    }


async def test_discord_posts_without_mentions_and_within_the_limit():
    seen, http = transport(204)
    long = Message("Agent", "@everyone " + "x" * 3000, "info")
    await DiscordChannel(HOOK, http).send(long)
    body = json.loads(seen[0].content)
    assert body["allowed_mentions"] == {"parse": []}
    assert len(body["content"]) == 2000


@pytest.mark.parametrize("make", ["ntfy", "discord"])
async def test_checks_only_read(make):
    seen, http = transport(body={"healthy": True, "token": "s3cret-hook-token"})
    channel = (
        NtfyChannel("https://ntfy.example", "t", "", http)
        if make == "ntfy"
        else DiscordChannel(HOOK, http)
    )
    await channel.check()
    assert [r.method for r in seen] == ["GET"]


async def test_ntfy_that_is_not_healthy_fails_the_check():
    _, http = transport(body={"healthy": False})
    with pytest.raises(SendError):
        await NtfyChannel("https://ntfy.example", "t", "", http).check()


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
        await DiscordChannel(HOOK, http).send(MESSAGE)
    assert caught.value.retry is retry
    assert "s3cret" not in str(caught.value)
    assert caught.value.__cause__ is None


def test_webhooks_are_redacted_from_logs():
    assert "s3cret" not in redact(f"POST {HOOK} failed")


def test_fixtures_never_build_a_real_channel(tmp_path):
    settings = Settings(
        _env_file=None,
        SUNNY_OS_FIXTURES=True,
        SUNNY_OS_NTFY_URL="https://ntfy.example",
        SUNNY_OS_NTFY_TOPIC="real-topic",
        SUNNY_OS_DISCORD_WEBHOOK_URL=HOOK,
    )
    channels = build_channels(settings)
    assert {type(channels[n]) for n in ("ntfy", "discord")} == {FixtureChannel}
    assert channels["homeassistant"].mode == "unconfigured"


def test_real_mode_without_settings_is_unconfigured():
    channels = build_channels(Settings(_env_file=None, SUNNY_OS_FIXTURES=False))
    assert {c.mode for c in channels.values()} == {"unconfigured"}
    configured = build_channels(
        Settings(
            _env_file=None,
            SUNNY_OS_FIXTURES=False,
            SUNNY_OS_NTFY_URL="https://ntfy.example",
            SUNNY_OS_NTFY_TOPIC="topic",
            SUNNY_OS_DISCORD_WEBHOOK_URL=HOOK,
        )
    )
    assert configured["ntfy"].mode == configured["discord"].mode == "real"


def test_the_wake_channel_is_only_an_interface():
    with pytest.raises(TypeError):
        WakeChannel()  # type: ignore[abstract]


def test_routes_and_limits_are_read_from_settings():
    routes = parse_routes("info=ntfy+discord+homeassistant, important=nothing, wake=ntfy")
    assert routes == {"info": ["ntfy", "discord"], "important": [], "wake": []}
    assert parse_limits("ntfy=2/60, discord=0/60, x=a/b, y=1") == {"ntfy": (2, 60)}


# ── the service ───────────────────────────────────────────────────────────────


@pytest.fixture
def notifier(core):
    core.sleep._listeners.clear()
    return core.notifier


def sent(notifier, channel):
    return [m.title for m in notifier.channels[channel].sent]


async def test_tiers_go_to_their_channels(notifier):
    notifier.notify("info", "I", "b", "t")
    notifier.notify("important", "P", "b", "t")
    notifier.notify("wake", "W", "b", "t")
    await notifier.deliver_due()
    assert (sent(notifier, "discord"), sent(notifier, "ntfy")) == (["I"], ["P"])
    wake = next(d for d in notifier.history() if d.tier == "wake")
    assert (wake.status, wake.channel) == ("unavailable", "homeassistant")
    assert "not built" in wake.detail


async def test_routing_can_change_but_wake_stays_reserved(notifier):
    notifier.set_routes(NotifyRoutes(info=["ntfy"], important=[], wake=["homeassistant"]))
    notifier.notify("info", "I", "b", "t")
    notifier.notify("important", "P", "b", "t")
    await notifier.deliver_due()
    assert (sent(notifier, "discord"), sent(notifier, "ntfy")) == ([], ["I"])
    assert next(d for d in notifier.history() if d.title == "P").status == "off"
    for bad in (
        NotifyRoutes(info=["homeassistant"], important=[], wake=[]),
        NotifyRoutes(info=[], important=[], wake=["ntfy"]),
    ):
        with pytest.raises(ValueError):
            notifier.set_routes(bad)


async def test_sleeping_queues_and_waking_sends(core, notifier, clock):
    core.sleep.toggle("sleeping")
    notifier.notify("important", "Held", "b", "t")
    await notifier.deliver_due()
    assert sent(notifier, "ntfy") == []
    assert notifier.history()[0].status == "queued"
    clock.advance(hours=7)
    core.sleep.toggle("awake")
    await notifier.deliver_due()
    await notifier.deliver_due()
    assert sent(notifier, "ntfy") == ["Held"]


async def test_cant_sleep_is_not_sleeping(core, notifier):
    core.sleep.toggle("cant_sleep")
    notifier.notify("important", "Now", "b", "t")
    await notifier.deliver_due()
    assert sent(notifier, "ntfy") == ["Now"]


async def test_info_over_the_limit_is_dropped_and_important_waits(notifier, clock):
    notifier.limits = {"ntfy": (2, 600), "discord": (2, 600)}
    for n in range(3):
        notifier.notify("info", f"i{n}", "b", "t")
        notifier.notify("important", f"p{n}", "b", "t")
    await notifier.deliver_due()
    assert sent(notifier, "discord") == ["i0", "i1"]
    assert sent(notifier, "ntfy") == ["p0", "p1"]
    states = {d.title: d.status for d in notifier.history()}
    assert (states["i2"], states["p2"]) == ("rate_limited", "pending")
    # An alarm is never held back by the limit.
    notifier.notify("important", "alarm", "b", "t", exempt_limit=True)
    await notifier.deliver_due()
    assert sent(notifier, "ntfy")[-1] == "alarm"
    clock.advance(minutes=10, seconds=1)
    await notifier.deliver_due()
    assert sent(notifier, "ntfy")[-1] == "p2"
    assert sent(notifier, "discord") == ["i0", "i1"]


async def test_collapsing_drops_a_repeat_for_five_minutes(notifier, clock):
    for _ in range(3):
        notifier.notify("info", "Same", "b", "t", collapse=True)
    assert len(notifier.history()) == 1
    clock.advance(minutes=5, seconds=1)
    assert notifier.notify("info", "Same", "b", "t", collapse=True)


class Failing(FixtureChannel):
    def __init__(self, errors):
        super().__init__("ntfy", "ntfy")
        self.errors = list(errors)
        self.calls = 0

    async def send(self, message):
        self.calls += 1
        if self.errors:
            raise self.errors.pop(0)
        await super().send(message)


async def test_retries_what_surely_did_not_arrive(notifier, clock):
    channel = notifier.channels["ntfy"] = Failing([SendError("down", retry=True)] * 2)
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
    channel = notifier.channels["ntfy"] = Failing([SendError("down", retry=True)] * 9)
    [row] = notifier.notify("important", "R", "b", "t")
    for _ in range(6):
        await notifier.deliver_due()
        clock.advance(minutes=6)
    assert (notifier.get([row])[0].status, channel.calls) == ("failed", 3)


async def test_does_not_repeat_what_may_have_arrived(notifier, clock):
    channel = notifier.channels["ntfy"] = Failing([SendError("slow")])
    [row] = notifier.notify("important", "R", "b", "t")
    await notifier.deliver_due()
    clock.advance(hours=1)
    await notifier.deliver_due()
    assert (notifier.get([row])[0].status, channel.calls) == ("failed", 1)


async def test_a_retry_waits_for_the_morning(core, notifier, clock):
    notifier.channels["ntfy"] = Failing([SendError("down", retry=True)])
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
    assert done.status == "failed" and sent(notifier, "ntfy") == []


async def test_history_is_pruned_but_waiting_messages_stay(core, notifier, clock):
    core.sleep.toggle("sleeping")
    notifier.notify("important", "Waiting", "b", "t")
    notifier.set_routes(NotifyRoutes(info=[], important=["ntfy"], wake=[]))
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
        ("important", "ntfy", "Approval needed: homelab"),
        ("info", "discord", "Agent error in school"),
    }
