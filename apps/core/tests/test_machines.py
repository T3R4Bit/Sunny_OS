"""The owner's devices and logins, and the copy Sunny gets."""

import json

import httpx
import pytest
from pydantic import ValidationError
from sunny_os_core.hermes.base import HermesProfileMissing, HermesUnavailable
from sunny_os_core.hermes.real import RealHermes
from sunny_os_core.machines import (
    DESCRIPTION,
    MARKER,
    SKILL,
    MachineRefused,
    MachineShares,
    MachineStore,
    read_ssh_config,
    read_tailscale,
    skill_text,
)
from sunny_os_core.schemas import (
    INTERNET,
    LocalNetwork,
    LocalNetworkIn,
    Machine,
    MachineIn,
    MachineItem,
    MachineLogin,
    MachinePart,
    MachineUplink,
)

TAILSCALE = """
100.64.0.7    nas            owner@  linux    active; direct 192.168.1.10:41641, tx 1 rx 2
100.64.0.8    m700           owner@  linux    offline, last seen 23h ago
100.64.0.9    den-tv         owner@  android  offline
100.64.0.10   ipad-air       owner@  iOS      -
100.64.0.11   office-pc      owner@  windows  idle
# Health check:
#     - something is wrong
"""
SSH = """
Host *
    ServerAliveInterval 30

Host m700-agent
    HostName 100.64.0.8
    Port 44
    User agent
    IdentityFile ~/.ssh/m700_agent
    Port 99

Host "pi" other-name
    HostName=192.168.1.70
    User = pi

Host no-user
    HostName 192.168.1.71
Match host x
    User nobody
"""


def nas(**changes):
    return MachineIn(**({"name": "NAS", "kind": "server", "addresses": ["100.64.0.7"]} | changes))


@pytest.fixture
def store(core):
    return MachineStore(core.db, core.clock, ["core-own-token-value"])


# ── the list ──────────────────────────────────────────────────────────────────


def test_a_device_is_kept_changed_and_deleted(store):
    made = store.add(nas(addresses=["100.64.0.7", "NAS.lan", "nas.lan"]))
    assert made.addresses == ["100.64.0.7", "NAS.lan"]
    assert store.update(made.id, nas(name="Big NAS"))
    assert [m.name for m in store.all()] == ["Big NAS"]
    assert not store.update("m-nope", nas(name="x", addresses=["x"]))
    assert store.delete(made.id) and not store.delete(made.id)


def test_names_and_addresses_belong_to_one_device(store):
    store.add(nas())
    with pytest.raises(MachineRefused, match="already in the list"):
        store.add(nas(name="nas", addresses=["other"]))
    with pytest.raises(MachineRefused, match="already has the address"):
        store.add(nas(name="Other"))


@pytest.mark.parametrize(
    "entry",
    [
        {"logins": [{"user": "a", "kept_at": "-----BEGIN OPENSSH PRIVATE KEY-----"}]},
        {"logins": [{"user": "a", "note": "use core-own-token-value here"}]},
        {"addresses": ["100.64.0.7", "core-own-token-value"]},
        {"os": "Debian core-own-token-value"},
        {"hardware": [{"name": "disk", "note": "core-own-token-value"}]},
        {"items": [{"name": "app", "address": "core-own-token-value"}]},
    ],
)
def test_keys_and_cores_own_secrets_are_refused(store, entry):
    with pytest.raises(MachineRefused, match="say where it is kept"):
        store.add(nas(**entry))
    assert store.all() == []


@pytest.mark.parametrize(
    "bad",
    [
        {"addresses": ["http://nas"]},
        {"addresses": ["user:pw@nas"]},
        {"addresses": []},
        {"note": "one\ntwo"},
        {"logins": [{"user": "a b"}]},
        {"logins": [{"user": "root:secret"}]},
        {"logins": [{"user": "a", "port": 0}]},
        {"uplink": {"to": "Router"}},
        {"uplink": {"to": "m-1", "speed": "3G"}},
        {"items": [{"name": "app", "address": "two words"}]},
        {"hardware": [{"name": ""}]},
    ],
)
def test_only_plain_single_line_values_fit(bad):
    with pytest.raises(ValidationError):
        nas(**bad)


def wired(to, medium="cable", speed="1G"):
    return MachineUplink(to=to, medium=medium, speed=speed)


def test_a_device_connects_through_another_but_never_in_a_loop(store):
    router = store.add(
        nas(name="Router", kind="router", addresses=["10.0.0.1"], uplink=wired(INTERNET))
    )
    switch = store.add(nas(name="Switch", addresses=["10.0.0.2"], uplink=wired(router.id)))
    box = store.add(nas(uplink=wired(switch.id, speed="2.5G")))
    with pytest.raises(MachineRefused, match="Switch already connects through this device"):
        store.update(router.id, nas(name="Router", addresses=["10.0.0.1"], uplink=wired(switch.id)))
    with pytest.raises(MachineRefused, match="cannot connect through itself"):
        store.update(box.id, nas(uplink=wired(box.id)))
    with pytest.raises(MachineRefused, match="not in the list"):
        store.add(nas(name="Lost", addresses=["10.0.0.9"], uplink=wired("m-nope")))
    assert store.update(box.id, nas(uplink=wired(router.id, "wifi", "")))


def test_deleting_a_device_keeps_what_connected_through_it(store):
    switch = store.add(nas(name="Switch", addresses=["10.0.0.2"]))
    box = store.add(nas(uplink=wired(switch.id)))
    assert store.delete(switch.id)
    kept = store.get(box.id)
    assert kept is not None and kept.uplink is None and kept.name == "NAS"


def test_sunny_os_runs_on_one_device(store):
    first = store.add(nas(core=True))
    second = store.add(nas(name="Other", addresses=["100.64.0.8"], core=True))
    assert [m.name for m in store.all() if m.core] == ["Other"]
    store.update(first.id, nas(core=True))
    assert store.get(second.id).core is False and store.get(first.id).core is True


def test_networks_keep_their_ids_and_a_removed_one_leaves_its_devices(store):
    lan, iot = store.set_networks(
        [LocalNetworkIn(name="LAN", subnet="192.168.1.7/24"), LocalNetworkIn(name="IoT", vlan=40)]
    )
    assert lan.subnet == "192.168.1.0/24" and lan.id.startswith("n-")
    box = store.add(nas(network=iot.id))
    with pytest.raises(MachineRefused, match="not in the list of networks"):
        store.add(nas(name="Other", addresses=["10.0.0.9"], network="n-nope"))
    renamed = LocalNetworkIn(**(lan.model_dump() | {"name": "Home"}))
    (home,) = store.set_networks([renamed])
    assert home.id == lan.id
    assert store.get(box.id).network == ""
    with pytest.raises(MachineRefused, match="two networks are called LAN"):
        store.set_networks([LocalNetworkIn(name="LAN"), LocalNetworkIn(name="lan")])
    with pytest.raises(ValidationError, match=r"192\.168\.1\.0/24"):
        LocalNetworkIn(name="Bad", subnet="192.168.1")
    with pytest.raises(ValidationError):
        LocalNetworkIn(name="Bad", vlan=4095)


# ── import ────────────────────────────────────────────────────────────────────


def test_tailscale_status_is_read():
    found = {m.name: (m.kind, m.addresses) for m in read_tailscale(TAILSCALE)}
    assert found == {
        "nas": ("server", ["100.64.0.7"]),
        "m700": ("server", ["100.64.0.8"]),
        "den-tv": ("tv", ["100.64.0.9"]),
        "ipad-air": ("tablet", ["100.64.0.10"]),
        "office-pc": ("computer", ["100.64.0.11"]),
    }


def test_ssh_config_is_read():
    agent, pi = read_ssh_config(SSH)
    assert (agent.name, agent.addresses) == ("m700-agent", ["100.64.0.8"])
    login = agent.logins[0]
    assert (login.user, login.port, login.method) == ("agent", 44, "key")
    assert login.kept_at == "~/.ssh/m700_agent" and not login.sunny
    assert (pi.name, pi.addresses, pi.logins[0].method) == ("pi", ["192.168.1.70"], "other")


def test_both_pasted_together_join_by_address_and_again_adds_nothing(store):
    first = store.import_text(SSH + TAILSCALE)
    assert "m700" in first.added and "m700-agent" not in first.added and first.updated == []
    m700 = next(m for m in store.all() if m.name == "m700")
    assert [x.user for x in m700.logins] == ["agent"]
    again = store.import_text(SSH + TAILSCALE)
    assert again.added == [] and again.updated == []


def test_an_import_keeps_what_the_owner_wrote(store):
    mine = MachineLogin(user="agent", port=44, kept_at="/mine", sunny=True)
    made = store.add(nas(name="Lenovo", note="Old server", addresses=["100.64.0.8"], logins=[mine]))
    assert store.import_text(SSH).added == ["pi"]
    kept = next(m for m in store.all() if m.id == made.id)
    assert kept == made


# ── Sunny's copy ──────────────────────────────────────────────────────────────


def test_the_skill_says_whose_each_login_is():
    logins = [
        MachineLogin(user="sunny", kept_at="/opt/data/.ssh/nas", sunny=True),
        MachineLogin(user="admin", method="password", kept_at="Vaultwarden"),
    ]
    text = skill_text([Machine(id="m-1", **nas(logins=logins, note="Storage").model_dump())])
    assert "(**yours**): user sunny, port 22, SSH key, kept at /opt/data/.ssh/nas" in text
    assert "(**owner only**): user admin, port 22, password, kept at Vaultwarden" in text
    assert text.startswith(f'---\nname: {SKILL}\ndescription: "{DESCRIPTION}"\n---\n')
    assert MARKER in text and len(DESCRIPTION) <= 60


def test_the_skill_says_what_a_device_is_where_it_connects_and_what_it_runs():
    lan = LocalNetworkIn(name="LAN", subnet="192.168.1.0/24", vlan=10).model_dump() | {"id": "n-1"}
    switch = Machine(id="m-1", **nas(name="Switch", addresses=["10.0.0.2"]).model_dump())
    box = nas(
        model="Custom build",
        os="TrueNAS 25.10",
        core=True,
        network="n-1",
        uplink=wired("m-1", speed="2.5G"),
        hardware=[MachinePart(kind="cpu", name="Ryzen 5")],
        items=[
            MachineItem(name="Jellyfin", address=":8096"),
            MachineItem(kind="pool", name="tank"),
        ],
    )
    text = skill_text([switch, Machine(id="m-2", **box.model_dump())], [LocalNetwork(**lan)])
    assert "- Model and system: Custom build · TrueNAS 25.10" in text
    assert "- Sunny OS core runs here." in text
    assert "- Network: LAN (192.168.1.0/24, VLAN 10)" in text
    assert "- Connects to: Switch by cable, 2.5G" in text
    assert "- Runs or keeps: Jellyfin (app, :8096); tank (pool)" in text
    assert "Ryzen" not in text


class Hermes:
    mode = "real"

    def __init__(self, *answers):
        self.answers = list(answers)
        self.saved = []

    async def save_skill(self, profile, name, content, marker):
        answer = self.answers.pop(0) if self.answers else None
        if answer:
            raise answer
        self.saved.append((profile, content))


def shares(core, store, hermes, profiles=("default",)):
    return MachineShares(core.db, core.clock, hermes, store, list(profiles))


async def test_sunny_gets_each_change_once(core, store):
    hermes = Hermes()
    share = shares(core, store, hermes)
    await share.send_if_due()
    await share.send()
    assert hermes.saved == [] and share.status().state == "empty"
    made = store.add(nas())
    assert share.status().state == "waiting"
    await share.send_if_due()
    await share.send_if_due()
    assert len(hermes.saved) == 1 and share.status().state == "sent"
    # Removing the last device is a change Sunny must hear about too.
    store.delete(made.id)
    await share.send_if_due()
    assert "None are listed." in hermes.saved[-1][1] and share.status().state == "sent"


async def test_a_failed_send_waits_but_a_new_change_goes_at_once(core, clock, store):
    down = HermesUnavailable("Hermes is down")
    hermes = Hermes(down, down)
    share = shares(core, store, hermes)
    store.add(nas())
    await share.send_if_due()
    assert share.status().state == "failed" and share.status().error == "Hermes is down"
    await share.send_if_due()
    assert len(hermes.answers) == 1
    clock.advance(minutes=10)
    await share.send_if_due()
    assert hermes.answers == []
    store.add(nas(name="Pi", addresses=["pi"]))
    await share.send_if_due()
    assert len(hermes.saved) == 1 and share.status().state == "sent"


async def test_a_list_only_some_profiles_got_is_still_cleared(core, clock, store):
    hermes = Hermes(None, HermesUnavailable("Hermes is down"))
    share = shares(core, store, hermes, ("default", "school"))
    made = store.add(nas())
    assert (await share.send()).state == "failed"
    assert [p for p, _ in hermes.saved] == ["default"]
    store.delete(made.id)
    assert share.status().state == "waiting"
    await share.send_if_due()
    assert share.status().state == "sent"
    assert [(p, "None are listed." in text) for p, text in hermes.saved[1:]] == [
        ("default", True),
        ("school", True),
    ]


async def test_undoing_a_half_sent_change_is_sent_again(core, store):
    hermes = Hermes(None, None, None, HermesUnavailable("Hermes is down"))
    share = shares(core, store, hermes, ("default", "school"))
    store.add(nas())
    assert (await share.send()).state == "sent"
    extra = store.add(nas(name="Pi", addresses=["pi"]))
    assert (await share.send()).state == "failed"
    store.delete(extra.id)
    # "default" still holds the list with the Pi in it.
    assert share.status().state == "waiting"
    await share.send_if_due()
    assert "### Pi" not in hermes.saved[-2][1] and hermes.saved[-2][0] == "default"


async def test_nothing_is_owed_to_a_hermes_that_was_never_set_up(core, store):
    hermes = Hermes(HermesUnavailable("Set HERMES_URL"))
    hermes.mode = "unconfigured"
    share = shares(core, store, hermes)
    made = store.add(nas())
    assert (await share.send()).state == "failed"
    store.delete(made.id)
    assert share.status().state == "empty"


async def test_a_profile_hermes_lacks_is_skipped(core, store):
    store.add(nas())
    missing = HermesProfileMissing("Profile 'school' does not exist.")
    hermes = Hermes(None, missing)
    share = shares(core, store, hermes, ("default", "school"))
    assert (await share.send()).state == "sent"
    assert [p for p, _ in hermes.saved] == ["default"]
    core.db.put("machines.share", {})
    only = shares(core, store, Hermes(missing), ("school",))
    assert (await only.send()).state == "failed"


def hermes_with(clock, skill, status=200):
    seen = []

    def answer(request: httpx.Request) -> httpx.Response:
        if request.method == "GET":
            assert dict(request.url.params) == {"name": SKILL, "profile": "default"}
            if skill is None:
                return httpx.Response(404, json={"detail": f"Skill '{SKILL}' not found."})
            return httpx.Response(200, json={"name": SKILL, "content": skill})
        seen.append((request.method, request.url.path, json.loads(request.content)))
        return httpx.Response(status, json={"success": status == 200})

    http = httpx.AsyncClient(base_url="http://hermes.test", transport=httpx.MockTransport(answer))
    return RealHermes("http://hermes.test", "t" * 32, ["default"], clock, http), seen


async def test_real_hermes_creates_replaces_or_leaves_the_skill(clock):
    body = {"name": SKILL, "content": f"{MARKER} new", "profile": "default"}

    async def save(skill, status=200):
        hermes, seen = hermes_with(clock, skill, status)
        await hermes.save_skill("default", SKILL, body["content"], MARKER)
        return seen

    assert await save(None) == [("POST", "/api/skills", body)]
    assert await save(f"{MARKER} old") == [("PUT", "/api/skills/content", body)]
    assert await save(body["content"]) == []
    with pytest.raises(HermesUnavailable, match="already has another skill"):
        await save("someone else's")
    with pytest.raises(HermesUnavailable, match=r"refused the my-devices skill \(400\)"):
        await save(None, status=400)


# ── routes and the map ────────────────────────────────────────────────────────


def test_routes_and_scopes(client, tokens):
    body = nas(name="New", addresses=["new.lan"]).model_dump()
    for preset in ("kiosk", "phone", "updater"):
        assert client.get("/api/machines", headers=tokens(preset)).status_code == 403
        assert client.post("/api/machines", headers=tokens(preset), json=body).status_code == 403
    assert client.get("/api/machines").status_code == 401
    web = tokens("web")
    made = client.post("/api/machines", headers=web, json=body).json()
    refused = client.post("/api/machines", headers=web, json=body)
    assert refused.status_code == 422 and refused.json()["detail"] == "New is already in the list"
    path = f"/api/machines/{made['id']}"
    assert client.put(path, headers=web, json=body | {"note": "x"}).status_code == 200
    assert client.post("/api/machines/share", headers=web).json()["state"] == "sent"
    found = client.post("/api/machines/import", headers=web, json={"text": SSH}).json()
    assert found["added"] == ["m700-agent", "pi"]
    assert client.delete(path, headers=web).status_code == 200
    assert client.delete(path, headers=web).status_code == 404
    assert client.put(path, headers=web, json=body).status_code == 404


async def test_the_map_joins_listed_devices_with_what_core_calls(core):
    await core.capabilities.check()
    await core.widgets.refresh("system")
    login = MachineLogin(user="hidden-user", kept_at="hidden-place")
    made = core.machines.add(
        nas(name="Storage", addresses=["192.168.1.10", "nas.example.ts.net"], logins=[login])
    )
    core.machines.add(nas(name="Phone", kind="phone", addresses=["100.64.0.20"]))
    core.machines.add(nas(name="m700", addresses=["100.64.0.8"]))
    found = core.network_map()
    hosts = {h.name: h for h in found.hosts}
    assert "TrueNAS" not in hosts and "M-700" not in hosts
    assert hosts["Storage"].machine_id == made.id and hosts["Storage"].online
    assert {s.id for s in hosts["Storage"].services} >= {"hermes", "metrics", "stt", "tts"}
    assert [s.id for s in hosts["m700"].services] == ["metrics"]
    assert hosts["Phone"].scope == "tailnet" and hosts["Phone"].services == []
    assert "hidden" not in found.model_dump_json()


async def test_the_device_core_runs_on_takes_its_folders(core):
    await core.capabilities.check()
    core.machines.add(nas(name="Storage", addresses=["nas.example.ts.net"], core=True))
    hosts = {h.name: h for h in core.network_map().hosts}
    assert "This machine" not in hosts
    storage = hosts["Storage"]
    assert storage.scope == "core" and storage.address == "nas.example.ts.net"
    assert {"vault", "hermes"} <= {s.id for s in storage.services}


def test_networks_route_needs_admin(client, tokens):
    body = {"networks": [{"name": "LAN", "subnet": "192.168.1.0/24"}]}
    for preset in ("kiosk", "phone"):
        assert (
            client.put("/api/machines/networks", headers=tokens(preset), json=body).status_code
            == 403
        )
    web = tokens("web")
    (lan,) = client.put("/api/machines/networks", headers=web, json=body).json()["networks"]
    assert client.get("/api/machines", headers=web).json()["networks"] == [lan]
    twins = {"networks": [{"name": "LAN"}, {"name": "LAN"}]}
    refused = client.put("/api/machines/networks", headers=web, json=twins)
    assert refused.status_code == 422 and refused.json()["detail"] == "two networks are called LAN"


async def test_the_fixture_lab_hangs_together(core):
    from sunny_os_core.fixtures.seed import seed_machines

    seed_machines(core)
    machines = {m.name: m for m in core.machines.all()}
    ids = {m.id: m.name for m in machines.values()}
    assert machines["Router"].uplink.to == INTERNET
    assert ids[machines["Laptop"].uplink.to] == "Access point"
    assert machines["Phone"].uplink is None
    assert [m.name for m in machines.values() if m.core] == ["TrueNAS"]
    networks = {n.id: n.name for n in core.machines.networks()}
    assert networks[machines["Home Assistant"].network] == "IoT"
