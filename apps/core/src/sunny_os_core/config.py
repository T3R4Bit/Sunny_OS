from __future__ import annotations

import ipaddress
from functools import cached_property
from pathlib import Path
from zoneinfo import ZoneInfo

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_CIDRS = "100.64.0.0/10,fd7a:115c:a1e0::/48,127.0.0.0/8,::1/128"
#: https://platform.claude.com/docs/en/api/ip-addresses, outbound, read on 2026-12-18. Every Claude
#: user shares them, so the key is what protects the door; this only keeps strangers from knocking.
CLAUDE_CIDRS = "160.79.104.0/21,153.61.208.0/20"
DEFAULT_WEIGHTS = (
    "sleep_duration=0.30,sleep_quality=0.25,body_battery=0.15,"
    "stress=0.10,resting_hr=0.10,training_load=0.10"
)
DEFAULT_ROUTES = "info=homeassistant,important=homeassistant,wake=homeassistant"
DEFAULT_LIMITS = "homeassistant=10/600"
#: Metrics targets that are not addresses: this computer, and the machine Hermes reports on.
BUILTIN_METRICS = ("local", "hermes")

Network = ipaddress.IPv4Network | ipaddress.IPv6Network


def _csv(value: str) -> list[str]:
    return [part.strip() for part in value.split(",") if part.strip()]


def _pairs(value: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for item in _csv(value):
        name, sep, rest = item.partition("=")
        if sep:
            out[name.strip()] = rest.strip()
    return out


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", populate_by_name=True)

    fixtures: bool = Field(default=False, alias="SUNNY_OS_FIXTURES")
    host: str = Field(default="127.0.0.1", alias="SUNNY_OS_HOST")
    port: int = Field(default=8787, alias="SUNNY_OS_PORT")
    data_dir: Path = Field(default=Path("./data"), alias="SUNNY_OS_DATA_DIR")
    vault_dir: Path = Field(default=Path("./vault"), alias="SUNNY_OS_VAULT_DIR")
    docs_root: Path | None = Field(default=None, alias="SUNNY_OS_DOCS_ROOT")
    projects_dir: Path | None = Field(default=None, alias="SUNNY_OS_PROJECTS_DIR")
    web_dist: Path | None = Field(default=None, alias="SUNNY_OS_WEB_DIST")
    #: Where the release build puts the signed desktop installer and latest.json.
    desktop_dir: Path | None = Field(default=None, alias="SUNNY_OS_DESKTOP_DIR")
    #: The server update script's results, mounted read-only (deploy/sunny_update.py).
    update_dir: Path | None = Field(default=None, alias="SUNNY_OS_UPDATE_DIR")
    timezone: str = Field(default="America/New_York", alias="SUNNY_OS_TIMEZONE")
    allowed_cidrs: str = Field(default=DEFAULT_CIDRS, alias="SUNNY_OS_ALLOWED_CIDRS")
    trusted_proxies: str = Field(default="", alias="SUNNY_OS_TRUSTED_PROXIES")
    cookie_secure: bool = Field(default=True, alias="SUNNY_OS_COOKIE_SECURE")

    hermes_url: str = Field(default="", alias="HERMES_URL")
    hermes_token: SecretStr = Field(default=SecretStr(""), alias="HERMES_DASHBOARD_SESSION_TOKEN")
    hermes_profiles: str = Field(default="default,school,finance", alias="SUNNY_OS_HERMES_PROFILES")

    ics_urls: SecretStr = Field(default=SecretStr(""), alias="SUNNY_OS_ICS_URLS")
    openweather_key: SecretStr = Field(default=SecretStr(""), alias="OPENWEATHER_API_KEY")
    lat: str = Field(default="", alias="SUNNY_OS_LAT")
    lon: str = Field(default="", alias="SUNNY_OS_LON")
    garmin_email: str = Field(default="", alias="GARMIN_EMAIL")
    garmin_password: SecretStr = Field(default=SecretStr(""), alias="GARMIN_PASSWORD")
    garmin_tokenstore: str = Field(default="", alias="SUNNY_OS_GARMIN_TOKENSTORE")
    money_csv_dir: str = Field(default="", alias="SUNNY_OS_MONEY_CSV_DIR")
    metrics_targets: str = Field(default="", alias="SUNNY_OS_METRICS_TARGETS")

    homeassistant_url: str = Field(default="", alias="SUNNY_OS_HOMEASSISTANT_URL")
    homeassistant_token: SecretStr = Field(
        default=SecretStr(""), alias="SUNNY_OS_HOMEASSISTANT_TOKEN"
    )
    homeassistant_notify: str = Field(default="", alias="SUNNY_OS_HOMEASSISTANT_NOTIFY")
    notify_routes: str = Field(default=DEFAULT_ROUTES, alias="SUNNY_OS_NOTIFY_ROUTES")
    notify_limits: str = Field(default=DEFAULT_LIMITS, alias="SUNNY_OS_NOTIFY_LIMITS")
    stt_url: str = Field(default="", alias="SUNNY_OS_STT_URL")
    stt_model: str = Field(default="Systran/faster-whisper-small", alias="SUNNY_OS_STT_MODEL")
    tts_url: str = Field(default="", alias="SUNNY_OS_TTS_URL")
    tts_model: str = Field(default="kokoro", alias="SUNNY_OS_TTS_MODEL")
    tts_voice: str = Field(default="af_heart", alias="SUNNY_OS_TTS_VOICE")
    #: Sent to both speech servers, when they ask for one.
    speech_key: SecretStr = Field(default=SecretStr(""), alias="SUNNY_OS_SPEECH_KEY")
    key_expiry: str = Field(default="", alias="SUNNY_OS_KEY_EXPIRY")

    #: A second port that serves assistants and nothing else, for an address on the internet. Off
    #: at 0. By default it answers only the addresses the Claude apps call from.
    mcp_port: int = Field(default=0, ge=0, le=65535, alias="SUNNY_OS_MCP_PORT")
    mcp_cidrs: str = Field(default=CLAUDE_CIDRS, alias="SUNNY_OS_MCP_ALLOWED_CIDRS")

    model_concurrency: int = Field(default=1, ge=1, le=8, alias="SUNNY_OS_MODEL_CONCURRENCY")
    day_spend_budget_usd: float = Field(default=5.0, alias="SUNNY_OS_DAY_SPEND_BUDGET_USD")
    night_spend_budget_usd: float = Field(default=0.75, alias="SUNNY_OS_NIGHT_SPEND_BUDGET_USD")
    usd_per_mtoken: float = Field(default=5.0, alias="SUNNY_OS_USD_PER_MTOKEN")
    research_allowlist: str = Field(default="", alias="SUNNY_OS_RESEARCH_ALLOWLIST")
    search_url: str = Field(default="", alias="SUNNY_OS_SEARCH_URL")
    mail_spend_budget_usd: float = Field(default=0.25, alias="SUNNY_OS_MAIL_SPEND_BUDGET_USD")
    research_max_fetches: int = Field(default=6, alias="SUNNY_OS_RESEARCH_MAX_FETCHES")
    readiness_weights: str = Field(default=DEFAULT_WEIGHTS, alias="SUNNY_OS_READINESS_WEIGHTS")

    @field_validator("projects_dir", "docs_root", "desktop_dir", "update_dir", mode="before")
    @classmethod
    def _empty_is_unset(cls, value: object) -> object:
        return None if value == "" else value

    @cached_property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.timezone)

    @cached_property
    def allowed_networks(self) -> list[Network]:
        return [ipaddress.ip_network(c, strict=False) for c in _csv(self.allowed_cidrs)]

    @cached_property
    def proxy_networks(self) -> list[Network]:
        return [ipaddress.ip_network(c, strict=False) for c in _csv(self.trusted_proxies)]

    @cached_property
    def mcp_networks(self) -> list[Network]:
        return [ipaddress.ip_network(c, strict=False) for c in _csv(self.mcp_cidrs)]

    @property
    def profiles(self) -> list[str]:
        return _csv(self.hermes_profiles) or ["default"]

    @property
    def calendar_urls(self) -> list[str]:
        return _csv(self.ics_urls.get_secret_value())

    @property
    def research_hosts(self) -> list[str]:
        return [h.lower() for h in _csv(self.research_allowlist)]

    @property
    def metric_endpoints(self) -> dict[str, str]:
        return _pairs(self.metrics_targets)

    @property
    def secret_values(self) -> list[str]:
        """Every configured string that must never reach a client or a log."""
        secret = [
            value.get_secret_value()
            for name in type(self).model_fields
            if isinstance(value := getattr(self, name), SecretStr)
        ]
        # Addresses can carry credentials, and a calendar list is several secrets in one.
        secret += [*self.calendar_urls, self.hermes_url]
        secret += [self.homeassistant_url, self.stt_url, self.tts_url, self.search_url]
        secret.append(self.garmin_email)
        secret += [v for v in self.metric_endpoints.values() if v not in BUILTIN_METRICS]
        return sorted({s for s in secret if len(s) >= 4}, key=len, reverse=True)

    @property
    def key_expiry_dates(self) -> dict[str, str]:
        return _pairs(self.key_expiry)

    @property
    def weights(self) -> dict[str, float]:
        return {k: float(v) for k, v in _pairs(self.readiness_weights).items()}
