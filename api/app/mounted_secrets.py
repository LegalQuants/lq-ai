"""Resolve one configured credential for this independently deployed service."""

import os
import stat


class SecretSourceConflict(RuntimeError):
    """Two active sources would make credential selection ambiguous."""


class InvalidSecretFile(RuntimeError):
    """Safe to surface in startup diagnostics, including outside Pydantic."""


def _open_nonblocking(path: str, flags: int) -> int:
    return os.open(path, flags | os.O_NONBLOCK)


def credential(
    name: str, direct: str | None, filename: str | None, *, http_header: bool = False
) -> str:
    if filename is None:
        return direct or ""
    if direct:
        raise SecretSourceConflict(f"Configure only one of {name} and {name}_FILE")
    if not filename.strip():
        raise InvalidSecretFile(f"{name}_FILE is blank")

    # Nonblocking open avoids waiting on a FIFO. Inspect the same descriptor
    # we read, including when a projected secret is reached via a symlink.
    try:
        with open(filename.strip(), "rb", opener=_open_nonblocking) as stream:
            mode = os.fstat(stream.fileno()).st_mode
            if not stat.S_ISREG(mode) or stat.S_IMODE(mode) not in (0o400, 0o600):
                raise InvalidSecretFile(
                    f"{name}_FILE requires a regular file with mode 0400 or 0600"
                )
            raw = stream.read(65537)
            if len(raw) > 65536:
                raise InvalidSecretFile(f"{name}_FILE exceeds 64 KiB")
            value = raw.decode("utf-8").strip()
    except (OSError, ValueError):
        # Raise outside the except block. OS and decoding errors can contain
        # the mount path or the confidential bytes even in exception context.
        pass
    else:
        if not value:
            raise InvalidSecretFile(f"{name}_FILE contains an empty credential")
        if http_header and not (value.isascii() and value.isprintable()):
            raise InvalidSecretFile(f"{name}_FILE must contain a printable ASCII header value")
        return value
    raise InvalidSecretFile(f"{name}_FILE must be readable UTF-8")
