"""External sources. Each has a real implementation, a fixture and an "unconfigured" state."""


class Unconfigured(Exception):
    """The source has no credentials or address yet."""


class SourceError(Exception):
    """The source is configured but did not answer usefully."""
