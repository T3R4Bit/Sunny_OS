import httpx
import pytest
from sunny_os_core.adapters import SourceError
from sunny_os_core.adapters.search import SearxSearch, build_search
from sunny_os_core.night.research import Fetcher, FetchRefused
from sunny_os_core.spend import BudgetExceeded

from .conftest import at


async def test_night_jobs_run_while_sleeping_and_only_once(core, clock):
    clock.set(at("2026-11-10 23:30"))
    core.sleep.engine.state = "sleeping"
    core.night.queue_research("topic", ["https://example.org/a"])
    assert await core.night.run() == 6
    runs = core.night.runs()
    assert {r.status for r in runs.runs} == {"ok"}
    assert runs.research[0].status == "done"
    assert await core.night.run() == 1, "only the sleep report is recompiled"


async def test_cant_sleep_prerunns_only_cheap_jobs(core):
    core.sleep.engine.state = "cant_sleep"
    await core.night.run(cheap_only=True)
    assert {r.job for r in core.night.runs().runs} == {
        "health_analysis",
        "self_check",
        "sleep_report",
    }


async def test_night_spend_cannot_eat_the_day_budget(core):
    core.llm.budgets["night"] = 0.000001
    with pytest.raises(BudgetExceeded):
        await core.llm.ask(
            "TASK: research", "x" * 100, priority="later", kind="test", bucket="night"
        )
    assert await core.llm.ask(
        "TASK: research", "x" * 100, priority="now", kind="test", bucket="day"
    )
    assert core.llm.spent("night") == 0 and core.llm.spent("day") > 0


async def test_at_most_three_research_topics(core):
    core.sleep.engine.state = "sleeping"
    for index in range(5):
        core.night.queue_research(f"topic {index}", ["https://example.org/a"])
    await core.night.run()
    assert sum(r.status == "done" for r in core.night.runs().research) == 3


def web(handler, allow=("example.org",), cap=3):
    http = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    return Fetcher(list(allow), cap, http)


async def test_research_allowlist_redirects_and_cap():
    def handler(request):
        if request.url.path == "/away":
            return httpx.Response(302, headers={"location": "https://evil.test/x"})
        return httpx.Response(200, text="<script>x()</script><p>hello</p>")

    fetcher = web(handler)
    assert await fetcher.fetch("https://docs.example.org/a") == "hello"
    for url in ("http://example.org/a", "https://evil.test/", "https://notexample.org/"):
        with pytest.raises(FetchRefused):
            await fetcher.fetch(url)
    with pytest.raises(FetchRefused):
        await fetcher.fetch("https://example.org/away")
    await fetcher.fetch("https://example.org/a")
    with pytest.raises(FetchRefused, match="cap"):
        await fetcher.fetch("https://example.org/a")


async def test_failing_widget_keeps_its_last_value(core, monkeypatch):
    from sunny_os_core.adapters import SourceError

    good = await core.widgets.refresh("weather")
    assert good.status == "ok"

    async def broken():
        raise SourceError("weather down")

    monkeypatch.setattr(core.weather, "current", broken)
    bad = await core.widgets.refresh("weather")
    assert bad.status == "error" and bad.data == good.data and bad.updated_at == good.updated_at
    assert (await core.widgets.refresh("tasks")).status == "ok"


async def test_a_topic_without_links_is_searched_within_the_allowlist(core):
    core.sleep.engine.state = "sleeping"
    core.night.queue_research("quiet fans", [])
    await core.night.run()
    row = core.night.runs().research[0]
    assert row.status == "done"
    # The search also offered a host that is not allowed.
    assert row.urls == ["https://example.org/found"]


async def test_a_failing_search_is_said_not_raised(core):
    async def down(query):
        raise SourceError("Search answered 403")

    core.search.find = down
    core.sleep.engine.state = "sleeping"
    core.night.queue_research("quiet fans", [])
    await core.night.run()
    row = core.night.runs().research[0]
    assert (row.status, row.summary) == ("no_sources", "Search answered 403.")


async def test_searxng_reply_and_address_rules():
    def handler(request):
        assert request.url.params["format"] == "json"
        return httpx.Response(200, json={"results": [{"url": "https://a.test/1"}, {"title": "x"}]})

    search = SearxSearch("http://nas.lan:8888", httpx.MockTransport(handler))
    assert await search.find("q") == ["https://a.test/1"]
    assert build_search("https://searx.example.com").mode == "unconfigured"
    assert build_search("").mode == "unconfigured"
