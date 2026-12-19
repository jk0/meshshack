"""Filters on the meshcore library logger."""

import logging

from app.config import _LibraryAdviceFilter, _RepeatSquelch


def _record(msg: str) -> logging.LogRecord:
    return logging.LogRecord("meshcore", logging.WARNING, __file__, 1, msg, None, None)


def test_library_advice_lines_are_dropped():
    advice = _LibraryAdviceFilter()
    assert not advice.filter(
        _record("*** please consider using send_login_sync instead of send_login")
    )
    assert advice.filter(_record("Serial Connection started"))


def test_repeats_are_summarised_once_then_suppressed():
    squelch = _RepeatSquelch(threshold=3)
    kept = [squelch.filter(_record("same")) for _ in range(5)]
    assert kept == [True, True, True, False, False]
