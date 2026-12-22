"""Builds every service once and wires them together."""

from __future__ import annotations

import asyncio
import logging
import os
import time
from collections.abc import Coroutine
from datetime import timedelta
from pathlib import Path
from urllib.parse import urlsplit

from .activity import ActivityLog
from .adapters import SourceError, calendar, system, voice, weather
from .adapters import search as websearch
from .assistant.ask import Asker
from .assistant.docs import DocSearch
from .assistant.wizard import ProjectWizard, WizardError
from .auth import AuthStore
from .bus import EventBus
from .capabilities import CapabilityRegistry, Integration, Pending
from .clock import Clock, iso, logging_day, parse_iso
from .compute import ComputeQueue, Priority
from .config import Settings
from .db import Database
from .debrief.checkin import Checkins
from .debrief.dump import Dumps
from .debrief.service import DebriefService
from .health import adapter as health_adapter
from .health.service import HealthService
from .hermes.base import HermesAdapter
from .hermes.fixture import FixtureHermes
from .hermes.real import RealHermes
from .hermes.unconfigured import UnconfiguredHermes
from .job_notices import JobNotices
from .machines import MachineShares, MachineStore
from .mail.service import MailService
from .mail.source import FixtureMail, UnconfiguredMail
from .money.adapter import MoneyAdapter, UnconfiguredMoney
from .money.csv_import import CsvMoney
from .money.fixture import FixtureMoney
from .money.service import MoneyService
from .network import build as build_network
from .network import endpoints_for
from .night.jobs import NightRunner
from .night.research import Fetcher
from .notes import HermesNotes
from .notify.channels import build_channels
from .notify.service import Notifier
from .pages.calendar import AllCalendars, SunnyCalendar
from .pages.store import PageStore
from .pi import PiUpdates
from .reminders.service import ReminderService
from .schemas import (
    AgentData,
    AgentEvent,
    ApprovalsData,
    ChatDelta,
    ComputeQueueData,
    EventsData,
    NetworkMap,
    QuestionItem,
    QuestionsData,
    SystemData,
    Tier,
    WeatherData,
)
from .security import RateLimiter
from .server_updates import UpdateNotices
from .shopping import ShoppingStore
from .sleep.engine import CANT_SLEEP, SLEEPING, Transition
from .sleep.service import SleepService
from .speaking import Speaking
from .spend import MODEL_LANE, Llm
from .splits import ChatSplits
from .stats import StatsService
from .tasks import TaskStore
from .weekly import ProblemLog, WeeklyCheck, note_unanswered
from .widgets import Source, WidgetHub

log = logging.getLogger(__name__)
TICK_SECONDS = 5
#: How late an alarm can be while core is running.
ALARM_TICK_SECONDS = 1
METRIC_EVERY = timedelta(minutes=5)
#: How often the vault is looked over for pages changed outside Sunny OS.
SCAN_SECONDS = 10


def _same_server(first: str, second: str) -> bool:
    one, two = urlsplit(first).netloc.lower(), urlsplit(second).netloc.lower()
    return bool(one) and one == two


class Core:
    def __init__(
        self,
        settings: Settings,
        clock: Clock | None = None,
        db: Database | None = None,
        hermes: HermesAdapter | None = None,
    ) -> None:
        self.settings = settings
        self.clock = clock or Clock(settings.tz)
        fixtures = settings.fixtures
        name = "fixtures.sqlite3" if fixtures else "sunny-os.sqlite3"
        self.db = db or Database(settings.data_dir / name)
        self.bus = EventBus()
        self.auth = AuthStore(self.db, self.clock)
        self.pi = PiUpdates(self.db, self.clock)
        self.pi_limit = RateLimiter(10, 60)
        self.signal_limit = RateLimiter(30, 60)
        self.login_limit = RateLimiter(10, 60)
        # The Pi screen and its taps, per device.
        self.toggle_limit = RateLimiter(12, 60)
        self.activity_limit = RateLimiter(60, 60)
        self.check_limit = RateLimiter(6, 60)
        self.test_limit = RateLimiter(10, 60)
        self.ask_limit = RateLimiter(12, 60)
        self.voice_limit = RateLimiter(30, 60)
        # A reply is spoken a sentence or two at a time.
        self.speak_limit = RateLimiter(120, 60)

        self.hermes = hermes or self._build_hermes()
        self.calendar: calendar.CalendarAdapter
        self.weather: weather.WeatherAdapter
        self.system: system.SystemAdapter
        health: health_adapter.HealthAdapter
        money: MoneyAdapter
        if fixtures:
            self.calendar = calendar.FixtureCalendar(self.clock)
            self.weather = weather.FixtureWeather(self.clock)
            self.system = system.FixtureSystem(self.clock)
            health = health_adapter.FixtureHealth(self.clock)
            money = FixtureMoney(self.clock)
        else:
            s = settings
            self.calendar = (
                calendar.IcsCalendar(s.calendar_urls, self.clock)
                if s.calendar_urls
                else calendar.UnconfiguredCalendar()
            )
            key = s.openweather_key.get_secret_value()
            self.weather = (
                weather.OpenWeather(key, s.lat, s.lon, self.clock)
                if key and s.lat and s.lon
                else weather.UnconfiguredWeather()
            )
            self.system = (
                system.PrometheusSystem(s.metric_endpoints, self.hermes.system_stats)
                if s.metric_endpoints
                else system.UnconfiguredSystem()
            )
            password = s.garmin_password.get_secret_value()
            health = (
                health_adapter.GarminHealth(s.garmin_email, password, s.garmin_tokenstore)
                if s.garmin_email and password
                else health_adapter.UnconfiguredHealth()
            )
            money = CsvMoney(s.money_csv_dir) if s.money_csv_dir else UnconfiguredMoney()

        speech_key = settings.speech_key.get_secret_value()
        self.stt: voice.SpeechToText = (
            voice.FixtureStt()
            if fixtures
            else voice.build_stt(settings.stt_url, settings.stt_model, speech_key)
        )
        self.tts: voice.TextToSpeech = (
            voice.FixtureTts()
            if fixtures
            else voice.build_tts(settings.tts_url, settings.tts_model, speech_key)
        )

        self.queue = ComputeQueue(self.clock, self._queue_changed)
        self.queue.add_lane(MODEL_LANE, settings.model_concurrency)
        # Speech has its own lanes, so it never waits behind a model. Two services on one server
        # share a lane.
        shared = not fixtures and _same_server(settings.stt_url, settings.tts_url)
        self.stt_lane = "speech" if shared else "speech to text"
        self.tts_lane = "speech" if shared else "text to speech"
        self.queue.add_lane(self.stt_lane)
        self.queue.add_lane(self.tts_lane)
        self._queue_publishing = False
        self.speaking = Speaking(
            self.db,
            self.clock,
            self.tts,
            settings.tts_voice,
            lambda priority, work: self.queue.run(self.tts_lane, priority, "text to speech", work),
        )

        self.sleep = SleepService(self.db, self.clock, self.bus)
        self.notifier = Notifier(
            self.db,
            self.clock,
            lambda: self.sleep.sleeping,
            build_channels(settings),
            settings.notify_routes,
            settings.notify_limits,
        )
        self.reminders = ReminderService(self.db, self.clock, self.bus, self.sleep, self.notifier)
        self.tasks = TaskStore(self.db, self.clock)
        self.shopping = ShoppingStore(self.db, self.clock)
        self.money = MoneyService(money, self.clock)
        self.health = HealthService(
            self.db, self.clock, health, self.weather, self.sleep, settings.weights
        )
        self.llm = Llm(
            self.db,
            self.clock,
            self.hermes,
            {
                "day": settings.day_spend_budget_usd,
                "night": settings.night_spend_budget_usd,
                "mail": settings.mail_spend_budget_usd,
            },
            settings.usd_per_mtoken,
            self.queue,
        )
        self.mail = MailService(
            self.db, self.clock, self.llm, FixtureMail() if fixtures else UnconfiguredMail()
        )
        self.splits = ChatSplits(self.db, self.clock, self.hermes)
        self.checkins = Checkins(self.db, self.clock)
        self.dumps = Dumps(self.db, self.clock, self.llm, self.tasks)
        self.search: websearch.Search = (
            websearch.FixtureSearch() if fixtures else websearch.build_search(settings.search_url)
        )
        self.night = NightRunner(
            self.db,
            self.clock,
            self.llm,
            self.hermes,
            self.sleep,
            self.health,
            settings.vault_dir,
            self._fetcher,
            self.search,
        )
        self.notes = HermesNotes(
            self.db, self.clock, self.hermes, settings.vault_dir, settings.secret_values
        )
        self.machines = MachineStore(self.db, self.clock, settings.secret_values)
        self.machine_shares = MachineShares(
            self.db, self.clock, self.hermes, self.machines, settings.profiles
        )
        # Fixtures keep to their own folder, so sample pages never land in the owner's vault.
        self.pages = PageStore(
            self.db,
            self.clock,
            settings.data_dir / "workspace" if fixtures else settings.vault_dir,
        )
        self.own_calendar = SunnyCalendar(self.pages, self.db, self.clock)
        self.debriefs = DebriefService(
            self.db,
            self.clock,
            settings.vault_dir,
            AllCalendars(self.own_calendar, self.calendar),
            self.weather,
            self.health,
            self.money,
            self.tasks,
            self.sleep,
            self.checkins,
            self.dumps,
            self.own_calendar,
        )
        self.activity = ActivityLog(self.db, self.clock, self.hermes, settings.profiles)
        self.stats = StatsService(
            self.db, self.clock, self.health, self.money, self.hermes, self.activity
        )
        # Fixtures keep to their own folder, whatever is configured.
        projects = settings.data_dir / "projects" if fixtures else settings.projects_dir
        self.wizard = ProjectWizard(
            projects,
            "fixture" if fixtures else "real" if projects else "unconfigured",
            self.clock,
        )
        self.widgets = WidgetHub(self.db, self.clock, self.bus, self._sources())
        self.job_notices = JobNotices(self.db, self.clock, self.hermes, self.notifier)
        self.update_notices = UpdateNotices(settings.update_dir, self.db, self.clock, self.notifier)
        self.capabilities = CapabilityRegistry(
            self.db,
            self.clock,
            self._integrations(),
            settings.secret_values,
            settings.key_expiry_dates,
        )
        self.weekly = WeeklyCheck(
            self.db,
            self.clock,
            self.capabilities,
            settings.vault_dir,
            lambda text: self.sleep.alert(text, private=True, source="weekly"),
        )
        self.problems = ProblemLog(self.db, self.clock, self.capabilities.scrub)
        docs_root = settings.docs_root or Path(__file__).resolve().parents[4]
        self.asker = Asker(
            self.llm,
            self.hermes,
            self.capabilities,
            DocSearch(docs_root),
            lambda question: note_unanswered(self.db, self.clock, question),
        )
        self.hermes.on(self._on_hermes)
        self.hermes.may_ask = lambda: not self.sleep.sleeping
        self.sleep.on_transition(self._on_transition)
        self._background: set[asyncio.Task] = set()
        self._refresh_queued: set[str] = set()
        self._scanning = False

    def _build_hermes(self) -> HermesAdapter:
        s = self.settings
        if s.fixtures:
            return FixtureHermes(self.clock)
        token = s.hermes_token.get_secret_value()
        if s.hermes_url and token:
            return RealHermes(s.hermes_url, token, s.profiles, self.clock)
        return UnconfiguredHermes()

    def _fetcher(self) -> Fetcher:
        if self.settings.fixtures:
            import httpx

            def canned(request: httpx.Request) -> httpx.Response:
                return httpx.Response(200, text=f"<p>Fixture page for {request.url.path}.</p>")

            return Fetcher(
                ["example.org"],
                self.settings.research_max_fetches,
                httpx.AsyncClient(transport=httpx.MockTransport(canned)),
            )
        return Fetcher(self.settings.research_hosts, self.settings.research_max_fetches)

    # ── widget sources ────────────────────────────────────────────────────────

    def _sources(self) -> list[Source]:
        async def sleep_state():
            return self.sleep.state()

        async def events():
            now = self.clock.now()
            found = await self.debriefs.events_between(now, now + timedelta(days=3))
            return EventsData(events=[e for e in found if parse_iso(e.end) > now][:8])

        async def tasks():
            return self.tasks.data()

        async def shopping():
            return self.shopping.data()

        async def agent():
            status = await self.hermes.status()
            return AgentData(
                sessions=await self.hermes.live_sessions(),
                gateway_latency_ms=status.latency_ms,
                version=status.version,
            )

        async def approvals():
            return ApprovalsData(pending=await self.hermes.approvals())

        async def questions():
            return QuestionsData(pending=await self.hermes.questions())

        async def readiness():
            data = self.health.today()
            if data.sleep_minutes is None and self.health.adapter.mode == "unconfigured":
                from .adapters import Unconfigured as Missing

                raise Missing("Set GARMIN_EMAIL and GARMIN_PASSWORD")
            return data

        async def weather_now():
            current = await self.weather.current()
            today = logging_day(self.clock.now())
            history = [d.pressure_hpa for d in self.health.days(14) if d.pressure_hpa is not None]
            yesterday = next(
                (
                    d.pressure_hpa
                    for d in self.health.days(3)
                    if d.day == (today - timedelta(days=1)).isoformat()
                ),
                None,
            )
            return WeatherData(
                **current.__dict__,
                pressure_change_24h=None
                if yesterday is None
                else round(current.pressure_hpa - yesterday, 1),
                pressure_series=history,
            )

        async def system_hosts():
            hosts = await self.system.hosts()
            self._record_metrics(hosts)
            return SystemData(hosts=hosts)

        return [
            Source("sleep", 30, sleep_state),
            Source("events", 300, events),
            Source("tasks", 60, tasks),
            Source("shopping", 60, shopping),
            Source("agent", 5, agent),
            Source("approvals", 10, approvals),
            # An agent's own words, so not for a screen others can see.
            Source("questions", 10, questions, kiosk=False),
            Source("readiness", 600, readiness),
            Source("weather", 900, weather_now),
            Source("money", 900, self.money.snapshot, "finance:read"),
            Source("system", 15, system_hosts),
            Source("activity", 120, self.activity.summary, kiosk=False),
        ]

    def _record_metrics(self, hosts: list) -> None:
        now = self.clock.now()
        last = self.db.get("metrics.last")
        if last and now - parse_iso(last) < METRIC_EVERY:
            return
        self.db.put("metrics.last", iso(now))
        self.db.many(
            "INSERT OR REPLACE INTO metrics (ts, name, value) VALUES (?,?,?)",
            [
                (iso(now), f"{h.name}:{key}", getattr(h, key))
                for h in hosts
                for key in ("cpu", "ram", "gpu")
                if getattr(h, key) is not None
            ],
        )

    # ── capabilities ──────────────────────────────────────────────────────────

    def _integrations(self) -> list[Integration]:
        """Every outside system, with a read-only way to tell whether it answers."""

        async def hermes() -> None:
            await self.hermes.status()
            # The status page can answer while the live connection is refused.
            await self.hermes.live_sessions()

        async def events() -> None:
            now = self.clock.now()
            await self.calendar.check(now, now + timedelta(days=1))

        async def weather_now() -> None:
            await self.weather.current()

        async def garmin() -> None:
            # Judged by the twice-daily sync: signing in for a check risks a locked account.
            if self.health.error:
                raise SourceError(self.health.error)
            if not self.db.get("health.last_sync"):
                raise Pending("waiting for the first sync")

        async def accounts() -> None:
            await self.money.adapter.accounts()

        async def hosts() -> None:
            offline = [h.name for h in await self.system.hosts() if not h.online]
            if offline:
                raise SourceError(f"offline: {', '.join(offline)}")

        async def vault() -> None:
            folder = self.settings.vault_dir
            if folder.exists() and not os.access(folder, os.W_OK):
                raise SourceError("the vault folder cannot be written")
            if not folder.exists() and not self.settings.fixtures:
                raise SourceError("the vault folder does not exist")

        def channel(name: str, *settings: str) -> Integration:
            found = self.notifier.channels[name]
            return Integration(
                name,
                found.name,
                lambda: found.mode,
                settings,
                found.check,
                getattr(found, "missing", ""),
            )

        async def projects() -> None:
            try:
                self.wizard.check()
            except WizardError as error:
                raise SourceError(str(error)) from error

        fixture_vault = "fixture" if self.settings.fixtures else "real"
        return [
            Integration(
                "hermes",
                "Hermes",
                lambda: self.hermes.mode,
                ("HERMES_URL", "HERMES_DASHBOARD_SESSION_TOKEN"),
                hermes,
                "Set HERMES_URL and HERMES_DASHBOARD_SESSION_TOKEN",
            ),
            Integration(
                "calendar",
                "Calendar",
                lambda: self.calendar.mode,
                ("SUNNY_OS_ICS_URLS",),
                events,
                "Set SUNNY_OS_ICS_URLS",
            ),
            Integration(
                "weather",
                "Weather",
                lambda: self.weather.mode,
                ("OPENWEATHER_API_KEY", "SUNNY_OS_LAT", "SUNNY_OS_LON"),
                weather_now,
                "Set OPENWEATHER_API_KEY, SUNNY_OS_LAT and SUNNY_OS_LON",
            ),
            Integration(
                "garmin",
                "Garmin",
                lambda: self.health.adapter.mode,
                ("GARMIN_EMAIL", "GARMIN_PASSWORD"),
                garmin,
                "Set GARMIN_EMAIL and GARMIN_PASSWORD",
            ),
            Integration(
                "money",
                "Money",
                lambda: self.money.adapter.mode,
                ("SUNNY_OS_MONEY_CSV_DIR",),
                accounts,
                "Set SUNNY_OS_MONEY_CSV_DIR",
            ),
            Integration(
                "metrics",
                "System metrics",
                lambda: self.system.mode,
                ("SUNNY_OS_METRICS_TARGETS",),
                hosts,
                "Set SUNNY_OS_METRICS_TARGETS",
            ),
            Integration("vault", "Vault", lambda: fixture_vault, ("SUNNY_OS_VAULT_DIR",), vault),
            Integration(
                "projects",
                "Projects folder",
                lambda: self.wizard.mode,
                ("SUNNY_OS_PROJECTS_DIR",),
                projects,
                "Set SUNNY_OS_PROJECTS_DIR",
            ),
            Integration(
                "mail",
                "Mail",
                lambda: self.mail.source.mode,
                (),
                lambda: self.mail.source.check(),
                self.mail.source.missing,
            ),
            Integration(
                "search",
                "Web search",
                lambda: self.search.mode,
                ("SUNNY_OS_SEARCH_URL", "SUNNY_OS_RESEARCH_ALLOWLIST"),
                lambda: self.search.check(),
                self.search.missing,
            ),
            Integration(
                "stt",
                "Speech to text",
                lambda: self.stt.mode,
                ("SUNNY_OS_STT_URL", "SUNNY_OS_STT_MODEL", "SUNNY_OS_SPEECH_KEY"),
                lambda: self.stt.check(),
                self.stt.missing,
            ),
            Integration(
                "tts",
                "Text to speech",
                lambda: self.tts.mode,
                (
                    "SUNNY_OS_TTS_URL",
                    "SUNNY_OS_TTS_MODEL",
                    "SUNNY_OS_TTS_VOICE",
                    "SUNNY_OS_SPEECH_KEY",
                ),
                lambda: self.tts.check(),
                self.tts.missing,
            ),
            channel(
                "homeassistant",
                "SUNNY_OS_HOMEASSISTANT_URL",
                "SUNNY_OS_HOMEASSISTANT_TOKEN",
                "SUNNY_OS_HOMEASSISTANT_NOTIFY",
            ),
        ]

    def network_map(self) -> NetworkMap:
        data = self.widgets.states["system"].data or {}
        online = {h["name"]: h["online"] for h in data.get("hosts", [])}
        return build_network(
            endpoints_for(self.settings),
            self.capabilities.list(),
            online,
            self.capabilities.scrub,
            self.machines.all(),
        )

    # ── compute ───────────────────────────────────────────────────────────────

    async def transcribe(self, audio: bytes, content_type: str, priority: Priority) -> str:
        return await self.queue.run(
            self.stt_lane,
            priority,
            "speech to text",
            lambda: self.stt.transcribe(audio, content_type),
        )

    def queue_data(self) -> ComputeQueueData:
        return ComputeQueueData.model_validate({"lanes": self.queue.snapshot()})

    def _queue_changed(self) -> None:
        """Tells open clients to read the queue again, once for a burst of changes."""
        if self._queue_publishing:
            return
        self._queue_publishing = True

        def publish() -> None:
            self._queue_publishing = False
            self.bus.publish("queue", {}, kiosk=False)

        asyncio.get_running_loop().call_later(0.1, publish)

    # ── wiring ────────────────────────────────────────────────────────────────

    def spawn(self, work: Coroutine) -> None:
        task = asyncio.create_task(work)
        self._background.add(task)
        task.add_done_callback(self._background.discard)

    def refresh_soon(self, *keys: str) -> None:
        """Coalesces bursts of changes into one fetch per widget."""
        for key in keys:
            if key in self._refresh_queued:
                continue
            self._refresh_queued.add(key)

            async def later(name: str = key) -> None:
                await asyncio.sleep(0.2)
                self._refresh_queued.discard(name)
                await self.widgets.refresh(name)

            self.spawn(later())

    def announce_pages(self) -> None:
        """Tells open clients which pages changed. Events are pages, so their widget reads again."""
        news = self.pages.take_news()
        if not (news.paths or news.moved or news.gone or news.categories):
            return
        self.bus.publish("pages", news.model_dump(), kiosk=False)
        self.refresh_soon("events")

    async def _first_scan(self) -> None:
        await self.scan_pages()
        if self.pages.root.is_dir():
            await asyncio.to_thread(self.debriefs.adopt_blocks)
            self.announce_pages()

    async def scan_pages(self) -> None:
        """Picks up pages changed outside Sunny OS: in Obsidian, or over a file share."""
        if self._scanning or not self.pages.root.is_dir():
            return
        self._scanning = True
        try:
            await asyncio.to_thread(self.pages.scan)
            self.announce_pages()
        except Exception:
            log.exception("the vault could not be read")
        finally:
            self._scanning = False

    def _on_hermes(self, kind: str, payload: object) -> None:
        if kind == "agent" and isinstance(payload, AgentEvent):
            self.activity.record(payload)
            self.bus.publish("agent", payload.model_dump(exclude_none=True))
            if payload.type == "approval":
                self._alert("important", f"Approval needed: {payload.project}")
            elif payload.type == "error":
                self._alert("info", f"Agent error in {payload.project}")
            elif payload.type == "session_end" and payload.session_id:
                self.night.queue_summary(payload.profile, payload.session_id)
            self.refresh_soon("agent")
        elif kind == "question" and isinstance(payload, QuestionItem):
            where = f" in {payload.project}" if payload.project else ""
            self._alert("important", f"Sunny has a question for you{where}")
        elif kind == "chat" and isinstance(payload, ChatDelta):
            self.bus.publish("chat", payload.model_dump(), scope="chat", chat=payload.session_id)
        elif kind == "changed":
            targets = {
                "approvals": ("approvals",),
                "questions": ("questions",),
                "sessions": ("agent",),
                "projects": ("activity",),
            }
            self.refresh_soon(*targets.get(str(payload), ()))

    def _alert(self, tier: Tier, text: str) -> None:
        """Shown in the app and pushed by tier. Both wait while the owner sleeps."""
        self.sleep.alert(text)
        self.notifier.notify(tier, "Sunny OS", text, "agent", collapse=True)

    def _on_transition(self, change: Transition) -> None:
        self.night.state_changed()
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return
        self.refresh_soon("sleep")
        if change.to_state == SLEEPING:
            self.spawn(self.night.run())
        elif change.to_state == CANT_SLEEP:
            self.spawn(self.night.run(cheap_only=True))

    async def _scheduler(self) -> None:
        pruned = None
        scanned = 0.0
        while True:
            try:
                self.sleep.tick()
                if time.monotonic() - scanned >= SCAN_SECONDS:
                    scanned = time.monotonic()
                    self.spawn(self.scan_pages())
                await self.widgets.poll_due(time.monotonic())
                self.spawn(self._slow_jobs())
                self.spawn(self.capabilities.check_due())
                self.spawn(self.mail.check_due())
                self.spawn(self.job_notices.check_due())
                self.spawn(self.update_notices.check_due())
                today = self.clock.now().date()
                if pruned != today:
                    pruned = today
                    self.activity.prune()
                    self.notifier.prune()
                    self.pages.prune()
                    self.db.run(
                        "DELETE FROM problems WHERE day < ?",
                        ((today - timedelta(days=30)).isoformat(),),
                    )
                    self.db.run(
                        "DELETE FROM metrics WHERE ts < ?",
                        (iso(self.clock.now() - timedelta(days=14)),),
                    )
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("scheduler tick failed")
            await asyncio.sleep(TICK_SECONDS)

    async def _alarms(self) -> None:
        """Its own quick loop, so a slow widget never delays an alarm."""
        while True:
            try:
                self.reminders.tick()
                if not self.notifier.busy:
                    self.spawn(self.notifier.deliver_due())
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("alarm tick failed")
            await asyncio.sleep(ALARM_TICK_SECONDS)

    async def _slow_jobs(self) -> None:
        if getattr(self, "_slow_running", False):
            return
        self._slow_running = True
        try:
            await self.health.capture_pressure()
            await self.health.backfill_pressure()
            await self.health.scheduled_sync()
            await self.debriefs.prewarm()
            await self.machine_shares.send_if_due()
            await self.notes.sync_if_due()
            # After the notes copy, so the vault it reads is up to date.
            await self.weekly.run_if_due()
        finally:
            self._slow_running = False

    async def start(self) -> None:
        logging.getLogger().addHandler(self.problems)
        if self.settings.fixtures:
            from .fixtures.seed import seed

            await seed(self)
        # A large vault takes a while the first time, and nothing else has to wait for it.
        self.spawn(self._first_scan())
        await self.hermes.start()
        self.notifier.recover()
        self._scheduler_task = asyncio.create_task(self._scheduler())
        self._alarm_task = asyncio.create_task(self._alarms())

    async def stop(self) -> None:
        tasks = [self._scheduler_task, self._alarm_task, *self._background]
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        # Running model calls record their spend, so this comes before the database closes.
        await self.queue.close()
        await self.hermes.stop()
        logging.getLogger().removeHandler(self.problems)
        self.db.close()
