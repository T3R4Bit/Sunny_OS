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
    INTERNET,
    LocalNetwork,
    LocalNetworkIn,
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
NETWORKS_KEY = "machines.networks"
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


def _entry(machine: Machine, **changes: object) -> MachineIn:
    return MachineIn(**(machine.model_dump(exclude={"id"}) | changes))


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

    def get(self, machine_id: str) -> Machine | None:
        row = self.db.one("SELECT id, body FROM machines WHERE id = ?", (machine_id,))
        return Machine(id=row["id"], **json.loads(row["body"])) if row else None

    def add(self, entry: MachineIn) -> Machine:
        if len(self.all()) >= MACHINE_LIMIT:
            raise MachineRefused(f"the list holds at most {MACHINE_LIMIT} devices")
        entry = self._checked(entry, None)
        machine = Machine(id="m-" + secrets.token_hex(6), **entry.model_dump())
        with self.db.transaction():
            if entry.core:
                self._release_core(machine.id)
            self.db.run(
                "INSERT INTO machines (id, body, created_at) VALUES (?,?,?)",
                (machine.id, entry.model_dump_json(), iso(self.clock.now())),
            )
        return machine

    def update(self, machine_id: str, entry: MachineIn) -> bool:
        entry = self._checked(entry, machine_id)
        with self.db.transaction():
            changed = self._write(machine_id, entry)
            if changed and entry.core:
                self._release_core(machine_id)
        return changed

    def delete(self, machine_id: str) -> bool:
        """Devices that connected through this one are kept, with no connection."""
        with self.db.transaction():
            if not self.db.change("DELETE FROM machines WHERE id = ?", (machine_id,)):
                return False
            for other in self.all():
                if other.uplink and other.uplink.to == machine_id:
                    self._write(other.id, _entry(other, uplink=None))
        return True

    def _write(self, machine_id: str, entry: MachineIn) -> bool:
        return bool(
            self.db.change(
                "UPDATE machines SET body = ? WHERE id = ?", (entry.model_dump_json(), machine_id)
            )
        )

    def _release_core(self, machine_id: str) -> None:
        """Core runs on one machine, so marking another moves the mark."""
        for other in self.all():
            if other.core and other.id != machine_id:
                self._write(other.id, _entry(other, core=False))

    def _checked(self, entry: MachineIn, machine_id: str | None) -> MachineIn:
        # An earlier spelling of the same address is the one kept.
        addresses = list({a.lower(): a for a in reversed(entry.addresses)}.values())[::-1]
        entry = entry.model_copy(update={"addresses": addresses})
        machines = {m.id: m for m in self.all()}
        for other in machines.values():
            if other.id == machine_id:
                continue
            if other.name.casefold() == entry.name.casefold():
                raise MachineRefused(f"{other.name} is already in the list")
            shared = {a.lower() for a in other.addresses} & {a.lower() for a in addresses}
            if shared:
                raise MachineRefused(f"{other.name} already has the address {min(shared)}")
        if entry.network and entry.network not in {n.id for n in self.networks()}:
            raise MachineRefused("that network is not in the list of networks")
        if entry.uplink and entry.uplink.to != INTERNET:
            self._check_uplink(entry.uplink.to, machine_id, machines)
        texts = [entry.name, entry.note, entry.model, entry.os, *addresses]
        for login in entry.logins:
            texts += [login.user, login.kept_at, login.note]
        for part in entry.hardware:
            texts += [part.name, part.note]
        for item in entry.items:
            texts += [item.name, item.address, item.note]
        self._refuse_secrets(texts)
        return entry

    @staticmethod
    def _check_uplink(to: str, machine_id: str | None, machines: dict[str, Machine]) -> None:
        if to == machine_id:
            raise MachineRefused("a device cannot connect through itself")
        if to not in machines:
            raise MachineRefused("the device it connects to is not in the list")
        seen: set[str] = set()
        step: str | None = to
        while step in machines and step not in seen:
            seen.add(step)
            if step == machine_id:
                raise MachineRefused(f"{machines[to].name} already connects through this device")
            uplink = machines[step].uplink
            step = uplink.to if uplink else None

    def _refuse_secrets(self, texts: list[str]) -> None:
        for text in texts:
            if "PRIVATE KEY" in text or any(s in text for s in self.hidden):
                raise MachineRefused(
                    "that looks like a key or password; say where it is kept instead"
                )

    # ── networks ──────────────────────────────────────────────────────────────

    def networks(self) -> list[LocalNetwork]:
        return [LocalNetwork(**n) for n in self.db.get(NETWORKS_KEY, [])]

    def set_networks(self, entries: list[LocalNetworkIn]) -> list[LocalNetwork]:
        """Replaces the list. A device on a network that is taken out is left on none."""
        known = {n.id for n in self.networks()}
        names: dict[str, str] = {}
        kept: list[LocalNetwork] = []
        for entry in entries:
            if first := names.get(entry.name.casefold()):
                raise MachineRefused(f"two networks are called {first}")
            names[entry.name.casefold()] = entry.name
            self._refuse_secrets([entry.name, entry.note])
            network_id = entry.id if entry.id in known else "n-" + secrets.token_hex(6)
            kept.append(LocalNetwork(**(entry.model_dump() | {"id": network_id})))
        ids = {n.id for n in kept}
        with self.db.transaction():
            self.db.put(NETWORKS_KEY, [n.model_dump() for n in kept])
            for machine in self.all():
                if machine.network and machine.network not in ids:
                    self._write(machine.id, _entry(machine, network=""))
        return kept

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


MEDIUMS = {"cable": "by cable", "wifi": "over Wi-Fi", "vpn": "over a VPN"}
ITEM_KINDS = {"app": "app", "vm": "VM", "container": "container", "pool": "pool", "share": "share"}


def connection(machine: Machine, names: dict[str, str]) -> str:
    """``Switch by cable, 2.5G``; empty when nothing is listed."""
    uplink = machine.uplink
    if uplink is None:
        return ""
    target = "the internet" if uplink.to == INTERNET else names.get(uplink.to, "")
    if not target:
        return ""
    speed = f", {uplink.speed}" if uplink.speed and uplink.medium == "cable" else ""
    return f"{target} {MEDIUMS[uplink.medium]}{speed}"


def skill_text(machines: list[Machine], networks: list[LocalNetwork] | None = None) -> str:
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
    names = {m.id: m.name for m in machines}
    found = {n.id: n for n in networks or []}
    for machine in machines:
        lines += [f"### {machine.name}", "", f"- Kind: {machine.kind}"]
        lines.append(f"- Addresses: {', '.join(machine.addresses)}")
        if machine.note:
            lines.append(f"- About: {machine.note}")
        if machine.model or machine.os:
            lines.append(
                f"- Model and system: {' · '.join(filter(None, (machine.model, machine.os)))}"
            )
        if machine.core:
            lines.append("- Sunny OS core runs here.")
        network = found.get(machine.network)
        if network:
            detail = ", ".join(
                filter(None, (network.subnet, f"VLAN {network.vlan}" if network.vlan else ""))
            )
            lines.append(f"- Network: {network.name}" + (f" ({detail})" if detail else ""))
        if linked := connection(machine, names):
            lines.append(f"- Connects to: {linked}")
        if machine.items:
            runs = [
                f"{item.name} ({', '.join(filter(None, (ITEM_KINDS[item.kind], item.address)))})"
                for item in machine.items
            ]
            lines.append(f"- Runs or keeps: {'; '.join(runs)}")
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
        text = skill_text(self.store.all(), self.store.networks())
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
