import aiosqlite


async def migrate(conn: aiosqlite.Connection) -> None:
    """Does nothing. Before 4.0.0 this added a channel to new installs.

    The number stays taken: databases count the migrations they have run.
    """
