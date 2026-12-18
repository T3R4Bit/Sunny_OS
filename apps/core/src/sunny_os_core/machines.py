"""The owner's devices and how to sign in to them, and the copy of that list Sunny works from.

A login says which user, port and method, and where its key or password is kept. The key or
password itself is never stored. Sunny gets the list as a Hermes skill, so every chat, schedule
and messaging channel reads the same one.
"""

from __future__ import annotations

import asyncio
import hashlib
import ipaddress
import json
import logging
import re
import secrets
from datetime import timedelta

from pydantic import ValidationError

from .clock import Clock, iso, parse_iso
from .db import Database
from .hermes.base import HermesAdapter, HermesProfileMissing, HermesUnavailable
from .schemas import (
    Machine,
    MachineImport,
    MachineIn,
    MachineKind,
    MachineLogin,
    MachineShare,
)

log = logging.getLogger(__name__)

MACHINE_LIMIT = 60
SKILL = "my-devices"
#: Found in every copy core wrote, so a skill of the same name by someone else is left alone.
MARKER = "Written by Sunny OS from its Network page."
#: Hermes shows 60 characters of a description and refuses a longer one.
DESCRIPTION = "Use before reaching any device. Addresses and SSH logins."
STATE_KEY = "machines.share"
RETRY = timedelta(minutes=10)

INTRO = f"""# The owner's devices and logins

{MARKER} Changes made here are overwritten. To correct
something, ask the owner to change it on that page.

## How to use this list

- It is right about addresses, user names, ports and where keys are kept. Where your memory or
  another skill says otherwise, use this list, and correct your memory.
- A login marked **yours** is one you may use. One marked **owner only** is listed so that you know
  it exists: do not use it, and do not look for its key or password.
- A login is not permission to change anything. Every rule on approvals and on protecting the
  owner's data still applies.
- No password or private key is in this list. Never ask for one in a chat and never print one.
- If a sign-in fails, say what failed. Do not try other user names, ports or addresses.

## Devices
"""


class MachineRefused(ValueError):
    """The entry cannot be saved, with the reason in words for the owner."""


# ── the list ──────────────────────────────────────────────────────────────────


class MachineStore:
    def __init__(self, db: Database, clock: Clock, hidden: list[str]) -> None:
        self.db = db
        self.clock = clock
        #: Core's own keys and passwords, which must not end up in the list.
        self.hidden = hidden

    def all(self) -> list[Machine]:
        rows = self.db.all("SELECT id, body FROM machines")
        found = [Machine(id=r["id"], **json.loads(r["body"])) for r in rows]
        return sorted(found, key=lambda m: m.name.casefold())

    def add(self, entry: MachineIn) -> Machine:
        if len(self.all()) >= MACHINE_LIMIT:
            raise MachineRefused(f"the list holds at most {MACHINE_LIMIT} devices")
        entry = self._checked(entry, None)
        machine = Machine(id="m-" + secrets.token_hex(6), **entry.model_dump())
        self.db.run(
            "INSERT INTO machines (id, body, created_at) VALUES (?,?,?)",
            (machine.id, entry.model_dump_json(), iso(self.clock.now())),
        )
        return machine

    def update(self, machine_id: str, entry: MachineIn) -> bool:
        entry = self._checked(entry, machine_id)
        return bool(
            self.db.change(
                "UPDATE machines SET body = ? WHERE id = ?", (entry.model_dump_json(), machine_id)
            )
        )

    def delete(self, machine_id: str) -> bool:
        return bool(self.db.change("DELETE FROM machines WHERE id = ?", (machine_id,)))

    def _checked(self, entry: MachineIn, machine_id: str | None) -> MachineIn:
        # An earlier spelling of the same address is the one kept.
        addresses = list({a.lower(): a for a in reversed(entry.addresses)}.values())[::-1]
        entry = entry.model_copy(update={"addresses": addresses})
        for other in self.all():
            if other.id == machine_id:
                continue
            if other.name.casefold() == entry.name.casefold():
                raise MachineRefused(f"{other.name} is already in the list")
            shared = {a.lower() for a in other.addresses} & {a.lower() for a in addresses}
            if shared:
                raise MachineRefused(f"{other.name} already has the address {min(shared)}")
        texts = [entry.name, entry.note, *addresses]
        for login in entry.logins:
            texts += [login.user, login.kept_at, login.note]
        for text in texts:
            if "PRIVATE KEY" in text or any(s in text for s in self.hidden):
                raise MachineRefused(
                    "that looks like a key or password; say where it is kept instead"
                )
        return entry

    # ── import ────────────────────────────────────────────────────────────────

    def import_text(self, text: str) -> MachineImport:
        """Reads ``tailscale status`` output, an SSH config, or both pasted together."""
        added: list[str] = []
        updated: list[str] = []
        for entry in (*read_tailscale(text), *read_ssh_config(text)):
            current = self._match(entry)
            if current is None:
                added.append(self.add(entry).name)
                continue
            merged = merge(current, entry)
            if merged != MachineIn(**current.model_dump(exclude={"id"})):
                self.update(current.id, merged)
                if current.name not in (*added, *updated):
                    updated.append(current.name)
        return MachineImport(added=added, updated=updated)

    def _match(self, entry: MachineIn) -> Machine | None:
        """The same address first; a name can be reused for something else."""
        machines = self.all()
        wanted = {a.lower() for a in entry.addresses}
        for machine in machines:
            if wanted & {a.lower() for a in machine.addresses}:
                return machine
        return next((m for m in machines if m.name.casefold() == entry.name.casefold()), None)


def merge(current: Machine, entry: MachineIn) -> MachineIn:
    """Adds what is new. Nothing the owner wrote is changed."""
    known = {a.lower() for a in current.addresses}
    addresses = [*current.addresses, *(a for a in entry.addresses if a.lower() not in known)]
    logins = list(current.logins)
    for login in entry.logins:
        if not any((login.user, login.port) == (x.user, x.port) for x in logins):
            logins.append(login)
    fresh = current.model_dump(exclude={"id"}) | {
        "addresses": addresses[:6],
        "logins": [x.model_dump() for x in logins[:12]],
    }
    return MachineIn(**fresh)


def _kind(system: str, name: str) -> MachineKind:
    system, name = system.lower(), name.lower()
    if re.search(r"(^|[-_])tv([-_]|$)", name):
        return "tv"
    if system in ("ios", "ipados", "android"):
        return "tablet" if "ipad" in name or "tablet" in name else "phone"
    return "server" if system in ("linux", "freebsd") else "computer"


def read_tailscale(text: str) -> list[MachineIn]:
    """Lines such as ``100.64.0.7  nas  owner@  linux  active; direct ...``."""
    out = []
    for line in text.splitlines():
        parts = line.split()
        if len(parts) < 4:
            continue
        try:
            ipaddress.ip_address(parts[0])
            out.append(
                MachineIn(name=parts[1], kind=_kind(parts[3], parts[1]), addresses=[parts[0]])
            )
        except (ValueError, ValidationError):
            continue
    return out


def read_ssh_config(text: str) -> list[MachineIn]:
    """Each named host. Patterns, and blocks without a user, say nothing about one device."""
    blocks: list[dict[str, str]] = []
    for line in text.splitlines():
        found = re.match(r"\s*([A-Za-z]+)(?:\s*=\s*|\s+)(.+?)\s*$", line)
        if not found:
            continue
        key, value = found.group(1).lower(), found.group(2).strip('"')
        if key in ("host", "match"):
            blocks.append({"name": value.split()[0].strip('"') if key == "host" else "*"})
        elif blocks:
            # SSH uses the first value it meets.
            blocks[-1].setdefault(key, value)
    out = []
    for block in blocks:
        name, user = block["name"], block.get("user")
        if not user or re.search(r"[*?!]", name):
            continue
        key_file = block.get("identityfile", "")
        try:
            login = MachineLogin(
                user=user,
                port=int(block.get("port", 22)),
                method="key" if key_file else "other",
                kept_at=key_file,
                note=f"SSH alias {name} on the owner's computer",
            )
            out.append(
                MachineIn(
                    name=name,
                    kind="server",
                    addresses=[block.get("hostname", name)],
                    logins=[login],
                )
            )
        except (ValueError, ValidationError):
            continue
    return out


# ── Sunny's copy ──────────────────────────────────────────────────────────────


def skill_text(machines: list[Machine]) -> str:
    lines = [
        "---",
        f"name: {SKILL}",
        f'description: "{DESCRIPTION}"',
        "---",
        "",
        INTRO,
    ]
    if not machines:
        lines.append("None are listed.")
    methods = {"key": "SSH key", "password": "password", "other": "other sign-in"}
    for machine in machines:
        lines += [f"### {machine.name}", "", f"- Kind: {machine.kind}"]
        lines.append(f"- Addresses: {', '.join(machine.addresses)}")
        if machine.note:
            lines.append(f"- About: {machine.note}")
        for login in machine.logins:
            kept = f", kept at {login.kept_at}" if login.kept_at else ""
            note = f". {login.note}" if login.note else ""
            whose = "yours" if login.sunny else "owner only"
            lines.append(
                f"- Login (**{whose}**): user {login.user}, port {login.port}, "
                f"{methods[login.method]}{kept}{note}"
            )
        if not machine.logins:
            lines.append("- Login: none listed")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


class MachineShares:
    """Keeps Sunny's copy the same as the list. A failed send is tried again later."""

    def __init__(
        self,
        db: Database,
        clock: Clock,
        hermes: HermesAdapter,
        store: MachineStore,
        profiles: list[str],
    ) -> None:
        self.db = db
        self.clock = clock
        self.hermes = hermes
        self.store = store
        self.profiles = profiles
        self._lock = asyncio.Lock()

    def _text(self) -> tuple[str, str]:
        text = skill_text(self.store.all())
        return text, hashlib.sha256("\n".join([*self.profiles, text]).encode()).hexdigest()

    def status(self) -> MachineShare:
        state = self.db.get(STATE_KEY) or {}
        sent_at = state.get("sent_at")
        if not sent_at and not state.get("begun") and not self.store.all():
            return MachineShare(state="empty")
        digest = self._text()[1]
        if state.get("digest") == digest:
            return MachineShare(state="sent", sent_at=sent_at)
        if state.get("failed") == digest:
            return MachineShare(state="failed", sent_at=sent_at, error=state.get("error", ""))
        return MachineShare(state="waiting", sent_at=sent_at)

    async def send_if_due(self) -> None:
        status = self.status()
        if status.state == "failed":
            tried = (self.db.get(STATE_KEY) or {}).get("tried_at")
            if tried and self.clock.now() - parse_iso(tried) < RETRY:
                return
        if status.state in ("waiting", "failed"):
            await self.send()

    async def send(self) -> MachineShare:
        async with self._lock:
            # Nothing was ever sent and there is nothing to say.
            if self.status().state == "empty":
                return self.status()
            text, digest = self._text()
            state = self.db.get(STATE_KEY) or {}
            now = iso(self.clock.now())
            if self.hermes.mode != "unconfigured":
                # Cut short, this can leave some profiles with the new text and some with the old,
                # so no earlier text counts as sent until a send gets through to all of them.
                state = {"begun": True, "sent_at": state.get("sent_at")}
                self.db.put(STATE_KEY, state)
            try:
                await self._save(text)
            except HermesUnavailable as error:
                log.warning("sending the device list failed: %s", error)
                self.db.put(
                    STATE_KEY, state | {"failed": digest, "error": str(error), "tried_at": now}
                )
            else:
                self.db.put(STATE_KEY, {"digest": digest, "sent_at": now})
            return self.status()

    async def _save(self, text: str) -> None:
        saved = 0
        missing: HermesProfileMissing | None = None
        for profile in self.profiles:
            try:
                await self.hermes.save_skill(profile, SKILL, text, MARKER)
                saved += 1
            except HermesProfileMissing as error:
                missing = error
        if missing and not saved:
            raise missing
