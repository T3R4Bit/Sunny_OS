from __future__ import annotations

import ipaddress
from functools import cached_property
from pathlib import Path
from zoneinfo import ZoneInfo

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

DEFAULT_CIDRS = "100.64.0.0/10,fd7a:115c:a1e0::/48,127.0.0.0/8,::1/128"
DEFAULT_WEIGHTS = (
    "sleep_duration=0.30,sleep_quality=0.25,body_battery=0.15,"
    "stress=0.10,resting_hr=0.10,training_load=0.10"
)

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

    fixtures: bool = Field(default=False, alias="PARHELION_FIXTURES")
    host: str = Field(default="127.0.0.1", alias="PARHELION_HOST")
    port: int = Field(default=8787, alias="PARHELION_PORT")
    data_dir: Path = Field(default=Path("./data"), alias="PARHELION_DATA_DIR")
    vault_dir: Path = Field(default=Path("./vault"), alias="PARHELION_VAULT_DIR")
    web_dist: Path | None = Field(default=None, alias="PARHELION_WEB_DIST")
    timezone: str = Field(default="America/New_York", alias="PARHELION_TIMEZONE")
    allowed_cidrs: str = Field(default=DEFAULT_CIDRS, alias="PARHELION_ALLOWED_CIDRS")
    trusted_proxies: str = Field(default="", alias="PARHELION_TRUSTED_PROXIES")
    cookie_secure: bool = Field(default=True, alias="PARHELION_COOKIE_SECURE")

    hermes_url: str = Field(default="", alias="HERMES_URL")
    hermes_token: SecretStr = Field(default=SecretStr(""), alias="HERMES_DASHBOARD_SESSION_TOKEN")
    hermes_profiles: str = Field(
        default="default,school,finance", alias="PARHELION_HERMES_PROFILES"
    )

    ics_urls: SecretStr = Field(default=SecretStr(""), alias="PARHELION_ICS_URLS")
    openweather_key: SecretStr = Field(default=SecretStr(""), alias="OPENWEATHER_API_KEY")
    lat: str = Field(default="", alias="PARHELION_LAT")
    lon: str = Field(default="", alias="PARHELION_LON")
    garmin_email: str = Field(default="", alias="GARMIN_EMAIL")
    garmin_password: SecretStr = Field(default=SecretStr(""), alias="GARMIN_PASSWORD")
    garmin_tokenstore: str = Field(default="", alias="PARHELION_GARMIN_TOKENSTORE")
    money_csv_dir: str = Field(default="", alias="PARHELION_MONEY_CSV_DIR")
    warren_url: str = Field(default="", alias="PARHELION_WARREN_URL")
    warren_token: SecretStr = Field(default=SecretStr(""), alias="PARHELION_WARREN_TOKEN")
    metrics_targets: str = Field(default="", alias="PARHELION_METRICS_TARGETS")

    day_spend_budget_usd: float = Field(default=5.0, alias="PARHELION_DAY_SPEND_BUDGET_USD")
    night_spend_budget_usd: float = Field(default=0.75, alias="PARHELION_NIGHT_SPEND_BUDGET_USD")
    usd_per_mtoken: float = Field(default=5.0, alias="PARHELION_USD_PER_MTOKEN")
    research_allowlist: str = Field(default="", alias="PARHELION_RESEARCH_ALLOWLIST")
    research_max_fetches: int = Field(default=6, alias="PARHELION_RESEARCH_MAX_FETCHES")
    readiness_weights: str = Field(default=DEFAULT_WEIGHTS, alias="PARHELION_READINESS_WEIGHTS")

    @cached_property
    def tz(self) -> ZoneInfo:
        return ZoneInfo(self.timezone)

    @cached_property
    def allowed_networks(self) -> list[Network]:
        return [ipaddress.ip_network(c, strict=False) for c in _csv(self.allowed_cidrs)]

    @cached_property
    def proxy_networks(self) -> list[Network]:
        return [ipaddress.ip_network(c, strict=False) for c in _csv(self.trusted_proxies)]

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
    def weights(self) -> dict[str, float]:
        return {k: float(v) for k, v in _pairs(self.readiness_weights).items()}
