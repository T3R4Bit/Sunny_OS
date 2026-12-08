from sunny_os_core import totp

PASSWORD = "correct horse battery"


def sign_in(http, **extra):
    body = {"username": "owner", "password": PASSWORD, **extra}
    return http.post("/api/auth/login", json=body)


def current_code(core, secret, steps=0):
    counter = int(core.auth.clock.now().timestamp() // totp.STEP)
    return totp.code_at(secret, counter + steps)


def enable(core):
    core.auth.set_password("owner", PASSWORD)
    secret = totp.new_secret()
    assert core.auth.enable_two_factor(secret, current_code(core, secret, -1))
    return secret


def test_codes_match_the_published_vectors():
    secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  # RFC 6238, SHA-1
    for moment, expected in ((59, "287082"), (1111111109, "081804"), (2000000000, "279037")):
        assert totp.code_at(secret, moment // totp.STEP) == expected
        assert totp.match(secret, expected, moment) == moment // totp.STEP


def test_a_new_browser_needs_a_code_once(client, core):
    secret = enable(core)
    asked = sign_in(client)
    assert asked.status_code == 401
    assert asked.json()["detail"] == "code required"
    assert "set-cookie" not in asked.headers
    good = sign_in(client, code=current_code(core, secret))
    assert good.status_code == 200
    assert good.json()["trusted"] is None
    assert sign_in(client).status_code == 200


def test_a_code_cannot_be_replayed(client, core):
    secret = enable(core)
    code = current_code(core, secret)
    assert sign_in(client, code=code).status_code == 200
    client.cookies.clear()
    again = sign_in(client, code=code)
    assert again.json()["detail"] == "wrong code"


def test_the_desktop_keeps_a_value_instead_of_a_cookie(client, core):
    secret = enable(core)
    first = sign_in(client, client="desktop", code=current_code(core, secret))
    trusted = first.json()["trusted"]
    assert trusted
    assert "set-cookie" not in first.headers
    assert sign_in(client, client="desktop", trusted=trusted).status_code == 200
    core.auth.set_password("owner", PASSWORD)
    assert sign_in(client, client="desktop", trusted=trusted).status_code == 401


def test_a_wrong_password_never_reveals_that_codes_are_on(client, core):
    enable(core)
    body = {"username": "owner", "password": "wrong horse battery"}
    response = client.post("/api/auth/login", json=body)
    assert response.json()["detail"] == "wrong username or password"


def test_codes_can_be_turned_off(client, core):
    enable(core)
    core.auth.disable_two_factor()
    assert sign_in(client).status_code == 200
