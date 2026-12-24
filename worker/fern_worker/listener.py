"""How a running analysis talks to whoever started it."""


class Cancelled(Exception):
    """The job was called off."""


class Listener:
    """The pipeline calls these often. Raising Cancelled from `stage` stops the job there."""

    def stage(self, name: str, fraction: float | None) -> None:
        """`fraction` is the share of this stage that is done, or None when it cannot be known."""

    def passed(self, name: str) -> None:
        """The files of the "sketch" or "full" pass are complete."""

    def say(self, text: str) -> None:
        """One line for a log."""
