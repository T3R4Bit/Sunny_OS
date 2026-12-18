"""Populates a fixture database. Reseeds when the logging day changes, so demos stay current."""

from __future__ import annotations

import json
import math
import shutil
from datetime import date, datetime, time, timedelta
from typing import TYPE_CHECKING

from ..adapters.weather import fixture_pressure
from ..clock import iso, logging_day
from ..hermes.fixture import PROJECTS
from ..pages import database
from ..schemas import (
    INTERNET,
    AgentEvent,
    DatabaseInfo,
    EventIn,
    LinkMedium,
    LinkSpeed,
    LocalNetworkIn,
    MachineIn,
    MachineItem,
    MachineLogin,
    MachinePart,
    MachineUplink,
)
from ..sleep.engine import SleepEngine

if TYPE_CHECKING:
    from ..container import Core

TABLES = (
    "signals",
    "transitions",
    "sleep_sessions",
    "checkins",
    "debriefs",
    "cards",
    "tasks",
    "shopping",
    "mail",
    "facts",
    "machines",
    "local_events",
    "dumps",
    "research",
    "night_runs",
    "spend",
    "events",
    "metrics",
    "health_days",
    "pages",
    "page_links",
    "page_search",
    "page_history",
    "alerts",
    "kv",
)


#: The made-up homelab the network map is drawn from, as its owner would list it.
NETWORKS = (
    LocalNetworkIn(name="LAN", subnet="192.168.1.0/24", note="trusted"),
    LocalNetworkIn(name="IoT", subnet="192.168.40.0/24", vlan=40, note="internet only"),
)
#: Each device with what it connects to (a name, or the internet), how, and its network.
MACHINES: tuple[tuple[MachineIn, str, LinkMedium, LinkSpeed, str], ...] = (
    (
        MachineIn(
            name="Router",
            kind="router",
            addresses=["192.168.1.1"],
            model="UniFi Cloud Gateway Ultra",
            os="UniFi OS 4.3",
        ),
        INTERNET,
        "cable",
        "1G",
        "LAN",
    ),
    (
        MachineIn(
            name="Switch",
            kind="switch",
            addresses=["192.168.1.2"],
            model="TP-Link TL-SG108-M2",
            note="8 ports, 2.5G",
        ),
        "Router",
        "cable",
        "1G",
        "LAN",
    ),
    (
        MachineIn(
            name="TrueNAS",
            kind="server",
            addresses=["nas.example.ts.net", "192.168.1.10"],
            note="Storage, Hermes and Sunny OS",
            model="Custom build",
            os="TrueNAS 25.10",
            core=True,
            logins=[
                MachineLogin(
                    user="sunny", port=22, kept_at="/opt/data/.ssh/nas_ed25519", sunny=True
                ),
                MachineLogin(user="admin", port=22, method="password", kept_at="Vaultwarden"),
            ],
            hardware=[
                MachinePart(kind="cpu", name="Ryzen 5 5600G", note="6 cores, 12 threads"),
                MachinePart(kind="memory", name="64 GB DDR4"),
                MachinePart(kind="storage", name="4x WD Red Plus 8 TB", note="RAIDZ1, tank"),
                MachinePart(kind="storage", name="2x Samsung 980 1 TB", note="mirror, apps"),
            ],
            items=[
                MachineItem(name="Sunny OS", address=":8787"),
                MachineItem(name="Hermes", address=":9119"),
                MachineItem(name="Jellyfin", address=":8096"),
                MachineItem(name="Vaultwarden", address=":8222"),
                MachineItem(kind="pool", name="tank", note="22 TB, 61% used"),
                MachineItem(kind="share", name="media", note="SMB"),
            ],
        ),
        "Switch",
        "cable",
        "2.5G",
        "LAN",
    ),
    (
        MachineIn(
            name="M-700",
            kind="server",
            addresses=["m700.example.ts.net"],
            model="Lenovo ThinkCentre M700 Tiny",
            os="Debian 13",
            logins=[MachineLogin(user="owner", port=44, kept_at="~/.ssh/m700 on the laptop")],
            items=[
                MachineItem(kind="container", name="Pi-hole", note="DNS for the LAN"),
                MachineItem(kind="container", name="Uptime Kuma", address=":3001"),
            ],
        ),
        "Switch",
        "cable",
        "1G",
        "LAN",
    ),
    (
        MachineIn(
            name="LLM server",
            kind="server",
            addresses=["llm.example.ts.net"],
            model="Custom build",
            os="Ubuntu 24.04",
            hardware=[
                MachinePart(kind="cpu", name="Ryzen 7 7700"),
                MachinePart(kind="gpu", name="RTX 3090", note="24 GB"),
                MachinePart(kind="memory", name="64 GB DDR5"),
            ],
            items=[MachineItem(name="Ollama", address=":11434")],
        ),
        "Switch",
        "cable",
        "2.5G",
        "LAN",
    ),
    (
        MachineIn(
            name="Home Assistant",
            kind="server",
            addresses=["homeassistant.example.ts.net", "192.168.40.5"],
            model="Home Assistant Green",
            os="Home Assistant OS 16",
        ),
        "Switch",
        "cable",
        "1G",
        "IoT",
    ),
    (
        MachineIn(
            name="Access point",
            kind="access_point",
            addresses=["192.168.1.3"],
            model="UniFi U6 Lite",
        ),
        "Switch",
        "cable",
        "1G",
        "LAN",
    ),
    (
        MachineIn(name="Laptop", kind="computer", addresses=["laptop.example.ts.net"]),
        "Access point",
        "wifi",
        "",
        "LAN",
    ),
    (
        MachineIn(name="Phone", kind="phone", addresses=["phone.example.ts.net"]),
        "",
        "cable",
        "",
        "",
    ),
)


def seed_machines(core: Core) -> None:
    networks = {n.name: n.id for n in core.machines.set_networks(list(NETWORKS))}
    made: dict[str, str] = {}
    for entry, to, medium, speed, network in MACHINES:
        uplink = None
        if to:
            target = INTERNET if to == INTERNET else made[to]
            uplink = MachineUplink(to=target, medium=medium, speed=speed)
        changes = {"uplink": uplink, "network": networks.get(network, "")}
        made[entry.name] = core.machines.add(entry.model_copy(update=changes)).id


#: Sample pages: where, name, text.
PAGES: tuple[tuple[str, str, str], ...] = (
    (
        "",
        "notes",
        "Anything that has no project yet.\n",
    ),
    (
        "projects",
        "FSAE aero",
        """---
status: active
icon: "🏎️"
---
Front and rear wings for the spring car. The goal is 60 kg of downforce at 60 km/h.

## Next

- [x] Pick the front wing profile
- [ ] Lay up the first endplate
- [ ] Book the shop for Saturday

## Notes

The layup plan is in [[Layup schedule]]. Numbers from the last run are in [[Test day, October]].

| Part | Mass | Status |
| --- | --- | --- |
| Front wing | 2.1 kg | in layup |
| Rear wing | 3.4 kg | waiting for moulds |
""",
    ),
    (
        "projects/FSAE aero",
        "Layup schedule",
        "Two plies of 200 gsm twill at 0/90 outside, one ply at 45 inside.\n\n"
        "1. Wax the mould twice\n2. Lay the outer plies\n3. Bag and hold for 8 hours\n",
    ),
    (
        "projects/FSAE aero",
        "Test day, October",
        "Wind from the north, 11 degrees. Straight-line runs only.\n\n"
        "> The rear wing stalled above 12 degrees.\n",
    ),
    (
        "projects",
        "Homelab move",
        "---\nstatus: someday\n---\nMove the NAS into the new rack without losing the pool.\n",
    ),
    (
        "templates",
        "Weekly plan",
        "## Three things that matter\n\n- [ ] \n- [ ] \n- [ ] \n\n## Notes\n",
    ),
    (
        "notes",
        "Pi image",
        "How the screen was set up, so it can be done again.\n\n"
        "```sh\nbash pi-kiosk.sh https://nas.example.ts.net/kiosk\n```\n",
    ),
    (
        "notes",
        "Reading list",
        "- [ ] Race Car Aerodynamics\n- [x] The Design of Everyday Things\n"
        "- [ ] Anything good on wind tunnel corrections, for [[FSAE aero]]\n",
    ),
)


#: The sample database: title, status, pages, tags, days until it should be finished.
BOOKS: tuple[tuple[str, str, int, list[str], int | None], ...] = (
    ("Race Car Aerodynamics", "Reading", 280, ["car"], 4),
    ("The Design of Everyday Things", "Done", 368, ["design"], None),
    ("Thinking in Systems", "To read", 240, ["design"], 20),
    ("Carroll Smith's Prepare to Win", "To read", 176, ["car"], 11),
)


def seed_database(core: Core, today: date) -> None:
    info = DatabaseInfo.model_validate(
        {
            "columns": [
                {"name": "Status", "kind": "select", "options": ["To read", "Reading", "Done"]},
                {"name": "Pages", "kind": "number"},
                {"name": "Tags", "kind": "multi", "options": ["car", "design"]},
                {"name": "Finish by", "kind": "date"},
            ],
            "views": [
                {"name": "Table", "totals": {"Pages": "sum"}, "sort": "Status"},
                {"name": "Board", "kind": "board", "group": "Status"},
                {"name": "Shelf", "kind": "gallery"},
                {"name": "Finish by", "kind": "calendar", "date": "Finish by"},
            ],
        }
    )
    core.pages.create("", "Reading", '---\nicon: "📚"\n---\n', "You")
    database.save(core.pages, "Reading", info, "You")
    for title, status, pages, tags, days in BOOKS:
        cells: dict[str, str | list[str]] = {"Status": status, "Pages": str(pages), "Tags": tags}
        if days is not None:
            cells["Finish by"] = (today + timedelta(days=days)).isoformat()
        database.add_row(core.pages, "Reading", title, cells, "", "You")


def seed_pages(core: Core, today: date) -> None:
    """Sample pages, in the fixtures' own folder and never in the owner's vault."""
    shutil.rmtree(core.pages.root, ignore_errors=True)
    for parent, title, text in PAGES:
        core.pages.create(parent, title, text, "You")
    seed_database(core, today)
    core.pages.append(
        "projects/FSAE aero/__m",
        "- Wings are tested in straight lines first, then on the skidpad.\n"
        "- Open: who cuts the rear wing moulds?",
        "",
        "Sunny",
    )
    for title, days, start, end, where, repeat in (
        ("Dentist", 2, "T15:00", "T15:45", "Main Street 4", ""),
        ("Project review", 1, "T13:00", "T14:00", "", "weekly"),
        ("Rent is due", 6, "", None, "", "monthly"),
    ):
        day = (today + timedelta(days=days)).isoformat()
        core.own_calendar.add(
            EventIn.model_validate(
                {
                    "title": title,
                    "start": day + start,
                    "end": None if end is None else day + end,
                    "location": where,
                    "repeat": repeat,
                }
            ),
            "You",
        )


async def seed(core: Core) -> bool:
    db, clock = core.db, core.clock
    now = clock.now()
    today = logging_day(now)
    if db.get("fixtures.seeded") == today.isoformat():
        return False
    for table in TABLES:
        db.run(f"DELETE FROM {table}")  # noqa: S608 - fixed table names
    core.sleep.engine = SleepEngine(clock, core.sleep.prior)

    await core.health.backfill()
    for back in range(0, 120):
        day = today - timedelta(days=back)
        core.health._merge(
            day.isoformat(), {"pressure_hpa": round(fixture_pressure(day.toordinal()))}
        )
    db.put("health.last_sync", iso(now - timedelta(hours=2)))

    # Nights: sleep sessions, and check-ins with a few honest gaps.
    for back in range(1, 61):
        night = today - timedelta(days=back)
        record = core.health.adapter.day(night + timedelta(days=1))  # type: ignore[attr-defined]
        db.run(
            "INSERT INTO sleep_sessions (night, start_ts, end_ts) VALUES (?,?,?)",
            (night.isoformat(), iso(record.sleep_start), iso(record.sleep_end)),
        )
        if back % 9 == 0:
            continue
        n = night.toordinal()
        swing = abs(fixture_pressure(n) - fixture_pressure(n - 1))
        answers = {
            "migraine": "yes" if swing > 5.5 or n % 17 == 0 else "no",
            "sleep_quality": ("poor", "fair", "good", "great")[n % 4],
            "mood": ("low", "flat", "okay", "good")[(n // 2) % 4],
        }
        for question, value in answers.items():
            db.run(
                "INSERT INTO checkins (day, question_id, value, ts) VALUES (?,?,?,?)",
                (night.isoformat(), question, value, iso(record.sleep_start)),
            )

    last_night = today - timedelta(days=1)
    session = core.sleep.session(last_night)
    if session:
        for stamp, before, after, why, score in (
            (
                session["start_ts"],
                "awake",
                "sleeping",
                "score held through the confirm window",
                0.95,
            ),
            (session["end_ts"], "sleeping", "waking", "wake alarm stopped", -0.25),
        ):
            db.run(
                "INSERT INTO transitions "
                "(ts, logging_day, from_state, to_state, score, reason, signals) "
                "VALUES (?,?,?,?,?,?,?)",
                (
                    stamp,
                    last_night.isoformat(),
                    before,
                    after,
                    score,
                    why,
                    json.dumps(["sleep focus on (+0.60)", "desktops idle or locked (+0.35)"]),
                ),
            )

    for title, days, category, done in (
        ("Submit ACCT 2100 chapter 9 homework", 1, "school", False),
        ("Order upright bearing spacers", 3, "fsae", False),
        ("Renew parking permit", 5, "admin", False),
        ("Review the monthly budget", 2, "finance", False),
        ("Back up the Pi image", None, "homelab", False),
        ("Email advisor about spring schedule", 0, "school", True),
        ("Replace M-700 case fan", 0, "homelab", True),
    ):
        task_id = core.tasks.add(
            title,
            None if days is None else (today + timedelta(days=days)).isoformat(),
            category,
            "fixture",
        )
        if done:
            core.tasks.toggle(task_id)

    seed_pages(core, today)
    await core.mail.read_new()
    core.shopping.add("Oat milk, Eggs, Dish soap, Zip ties")

    core.debriefs.add_card(
        "idea", "Cache weather by grid cell", "three jobs fetch the same forecast each night"
    )
    core.debriefs.add_card(
        "idea", "Move FSAE notes into the project", "twice this week a session searched for them"
    )
    block = datetime.combine(today + timedelta(days=1), time(12, 30), clock.tz)
    core.debriefs.add_card(
        "suggestion",
        f"{block:%a} 12:30 PM-3:30 PM  FSAE CAD block",
        "free between class and the gym",
        {"start": iso(block), "end": iso(block + timedelta(hours=3))},
    )
    for index, text in enumerate(
        ("Focus drops in long afternoon labs", "Prefers shop work on Saturday mornings")
    ):
        db.run(
            "INSERT INTO facts (id, day, text, kind, status, created_at) "
            "VALUES (?,?,?,?, 'pending', ?)",
            (f"fx-fact-{index}", last_night.isoformat(), text, "preference", iso(now)),
        )
    seed_machines(core)
    # Facts already kept, for the workspace's Memory tab.
    for index, (text, kind, days) in enumerate(
        (
            ("Works best on CAD in the morning, before classes", "preference", 2),
            ("Gets migraines after short nights", "fact", 5),
            ("Can't take calls during labs on Tuesday and Thursday", "constraint", 9),
        )
    ):
        kept = now - timedelta(days=days)
        db.run(
            "INSERT INTO facts (id, day, text, kind, status, created_at) "
            "VALUES (?,?,?,?, 'filed', ?)",
            (f"fx-kept-{index}", kept.date().isoformat(), text, kind, iso(kept)),
        )

    finished = iso(datetime.combine(today, time(3, 10), clock.tz))
    db.run(
        "INSERT INTO research (id, topic, urls, status, summary, sources, created_at, finished_at) "
        "VALUES (?,?,?, 'done', ?, 14, ?, ?)",
        (
            "r-fixture",
            "ZFS special vdev sizing",
            "[]",
            "Fixture research summary. Sources agree that metadata-only special vdevs stay small, "
            "and that the vdev needs the same redundancy as the pool.",
            finished,
            finished,
        ),
    )
    core.night.queue_research("Carbon upright layup schedules", ["https://example.org/layup"])
    for job in ("session_summaries", "context", "health_analysis", "research", "self_check"):
        db.run(
            "INSERT INTO night_runs (night, job, status, started_at, finished_at, spend_usd) "
            "VALUES (?,?, 'ok', ?, ?, ?)",
            (
                last_night.isoformat(),
                job,
                finished,
                finished,
                0.02 if job in ("context", "research") else 0,
            ),
        )

    # Six weeks of agent activity for the project charts.
    rows = []
    names = list(PROJECTS)
    for back in range(42, 0, -1):
        day = today - timedelta(days=back)
        n = day.toordinal()
        for index, project in enumerate(names):
            if (n + index * 3) % (index + 2):
                continue
            session_id = f"hist-{project}-{n}"
            stamp = datetime.combine(day, time(14 + index), clock.tz)
            kinds = ["session_start", *["tool_end"] * (4 + n % 5)]
            if (n + index) % 3 == 0:
                kinds.append("commit")
            if (n + index) % 11 == 0:
                kinds.append("error")
            for step, kind in enumerate([*kinds, "session_end"]):
                event = AgentEvent(
                    id=f"hist-{n}-{index}-{step}",
                    ts=iso(stamp + timedelta(minutes=step * 3)),
                    type=kind,  # type: ignore[arg-type]
                    node=project,
                    project=project,
                    profile=PROJECTS[project][0],
                    session_id=session_id,
                    action=kind.replace("_", " "),
                )
                rows.append((event.ts, event.type, event.model_dump_json(exclude_none=True)))
    db.many("INSERT INTO events (ts, type, body) VALUES (?,?,?)", rows)

    metrics = []
    for step in range(48 * 4, 0, -1):
        stamp = iso(now - timedelta(minutes=15 * step))
        for index, (host, base) in enumerate((("TrueNAS", 22), ("M-700", 14), ("LLM server", 35))):
            wave = math.sin(step / 7 + index)
            metrics.append((stamp, f"{host}:cpu", round(base + 9 * wave, 1)))
            metrics.append((stamp, f"{host}:ram", round(base + 30 + 4 * wave, 1)))
            if host == "LLM server":
                metrics.append((stamp, f"{host}:gpu", round(50 + 40 * math.sin(step / 5), 1)))
    db.many("INSERT OR REPLACE INTO metrics (ts, name, value) VALUES (?,?,?)", metrics)

    db.put("fixtures.seeded", today.isoformat())
    return True
