import json


def sign_in(client):
    assert client.post("/api/auth/fixture-login", json={"profile": "desktop"}).status_code == 200


def test_no_installer_means_no_update(client):
    sign_in(client)
    assert client.get("/api/desktop/update").json() == {"version": None, "signature": None}
    assert client.get("/api/desktop/installer").status_code == 404


def test_serves_the_bundled_installer(client, core, tmp_path):
    (tmp_path / "sunny-os-setup.exe").write_bytes(b"installer")
    latest = {"version": "0.1.7", "signature": "ab", "file": "sunny-os-setup.exe"}
    (tmp_path / "latest.json").write_text(json.dumps(latest))
    core.settings.desktop_dir = tmp_path
    sign_in(client)
    assert client.get("/api/desktop/update").json() == {"version": "0.1.7", "signature": "ab"}
    assert client.get("/api/desktop/installer").content == b"installer"


def test_a_file_name_cannot_leave_the_folder(client, core, tmp_path):
    latest = {"version": "0.1.7", "signature": "ab", "file": "../secret.exe"}
    (tmp_path / "latest.json").write_text(json.dumps(latest))
    core.settings.desktop_dir = tmp_path
    sign_in(client)
    assert client.get("/api/desktop/installer").status_code == 404


def test_needs_a_sign_in(client):
    assert client.get("/api/desktop/update").status_code == 401
