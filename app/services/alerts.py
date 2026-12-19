"""Monitor alerts: a toast in open tabs, plus fanout modules that opt in.

Repeater health and favorite watch report through here, so an alert also
reaches ntfy, Pushover and the rest when an Apprise-based integration has
"Send monitor alerts" on, not only a browser that happens to be open.
"""

from typing import Literal


def raise_alert(
    message: str, *, level: Literal["warning", "ok"], details: str | None = None
) -> None:
    from app.fanout.manager import fanout_manager
    from app.websocket import broadcast_error, broadcast_success, spawn_background

    if level == "warning":
        broadcast_error(message, details)
    else:
        broadcast_success(message, details)
    text = f"{message} {details}" if details else message
    spawn_background(fanout_manager.broadcast_alert({"message": text, "level": level}))
