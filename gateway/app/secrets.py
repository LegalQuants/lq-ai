"""Encrypted-at-rest secret resolution for ``gateway.yaml`` (ADR 0011).

Provider keys can live in ``gateway.yaml`` in one of two forms:

1. ``api_key_env: ANTHROPIC_API_KEY`` — the environment-variable path
   (existing; keys come from the host environment / .env file). The
   gateway resolves the key by looking up that env var at adapter
   build time.
2. ``api_key_encrypted: gAAAAAB...`` — the encrypted-at-rest path
   (new in ADR 0011). The value is a Fernet-wrapped ciphertext that
   the gateway decrypts using a master key supplied by the operator
   via :envvar:`LQ_AI_GATEWAY_MASTER_KEY`. Decryption happens
   in-memory at adapter build time; the plaintext key never lands on
   disk after the operator runs the encryption helper.

Both paths can coexist — different providers in the same
``gateway.yaml`` can pick whichever fits their threat model.

The master key is a urlsafe-base64 32-byte value generated once by
the operator (e.g., via :func:`generate_master_key`). The operator
stores it however they store other small high-value secrets — a
password manager, a hardware token, a one-line entry in their
secrets vault. The gateway never persists it.
"""

from __future__ import annotations

import os
import secrets
from collections.abc import Mapping, Set
from dataclasses import dataclass, field
from types import MappingProxyType

from cryptography.fernet import Fernet, InvalidToken

from app.mounted_secrets import InvalidSecretFile, credential

__all__ = [
    "MASTER_KEY_ENV",
    "DecryptError",
    "MasterKeyMissing",
    "ProviderKeyResolver",
    "encrypt_value",
    "generate_master_key",
]


MASTER_KEY_ENV = "LQ_AI_GATEWAY_MASTER_KEY"
"""Environment variable name the gateway reads to bind its master key."""


class MasterKeyMissing(RuntimeError):
    """Raised when ``api_key_encrypted`` is used but no master key is set."""


class DecryptError(RuntimeError):
    """Raised when an encrypted token cannot be decrypted with the master key.

    The two common causes — wrong master key vs corrupted/tampered
    ciphertext — are indistinguishable by Fernet design (authenticated
    encryption rejects both with the same error). The message names the
    provider so the operator can find the offending entry.
    """


def generate_master_key() -> str:
    """Generate a fresh urlsafe-base64 master key (32 bytes / 256 bits).

    Used by the encryption CLI helper. The returned string is what the
    operator stores as ``LQ_AI_GATEWAY_MASTER_KEY``.
    """

    return Fernet.generate_key().decode("ascii")


def encrypt_value(plaintext: str, *, master_key: str) -> str:
    """Wrap ``plaintext`` with the master key; return a Fernet token string.

    The returned token is what the operator pastes into ``gateway.yaml``
    under ``api_key_encrypted:``. Each call generates a fresh random
    nonce, so encrypting the same plaintext twice produces different
    tokens — which is correct for AEAD safety, even though it makes
    naive yaml-diff noisy.
    """

    if not plaintext:
        raise ValueError("encrypt_value() requires a non-empty plaintext")
    fernet = _fernet_from(master_key)
    return fernet.encrypt(plaintext.encode("utf-8")).decode("ascii")


def _fernet_from(master_key: str) -> Fernet:
    """Build a :class:`Fernet` from a master-key string, with a friendly error.

    The ``cryptography`` library raises a generic ``ValueError`` for
    misshapen keys; this wrapper reformats it as a :class:`MasterKeyMissing`
    with the env var name so operators know what to fix.
    """

    if not master_key:
        raise MasterKeyMissing(
            f"{MASTER_KEY_ENV} is not set. Generate a master key with "
            f"`python -m gateway.cli generate-master-key` and export it "
            f"before starting the gateway."
        )
    try:
        return Fernet(master_key.encode("ascii") if isinstance(master_key, str) else master_key)
    except (ValueError, TypeError):
        pass
    raise MasterKeyMissing(f"{MASTER_KEY_ENV} is malformed (must be urlsafe-base64 of 32 bytes)")


@dataclass(frozen=True, repr=False)
class ProviderKeyResolver:
    """Resolve provider API keys from gateway.yaml + environment + master key.

    The caller — typically each adapter's ``from_provider_config`` —
    asks the resolver for a single provider's key. The resolver tries
    the encrypted-at-rest path first (when the provider entry has
    ``api_key_encrypted``), then falls back to the env-var path
    (``api_key_env``), then returns ``""`` for providers that
    legitimately have no key (e.g., local Ollama).

    Storing the master key on the resolver instance lets adapters
    fetch it once at gateway lifespan startup and pass the resolver
    through; we don't re-read :envvar:`LQ_AI_GATEWAY_MASTER_KEY` on
    every key lookup. That also keeps tests hermetic — they can
    construct a resolver with their own master key + env mapping.
    """

    master_key: str | None
    """Operator-supplied master key, or ``None`` when no encrypted
    keys are in use. Encrypted-key lookups will raise
    :class:`MasterKeyMissing` when ``master_key`` is ``None``."""

    env: Mapping[str, str]
    """Snapshot of the environment used for ``api_key_env`` lookups.
    Defaults to :data:`os.environ` via :meth:`from_environ`."""

    unavailable: frozenset[str] = field(default_factory=frozenset)

    @classmethod
    def bind(
        cls,
        *,
        service_keys: Set[str],
        provider_keys: Set[str],
        provider_path_keys: Set[str] = frozenset(),
    ) -> ProviderKeyResolver:
        """Bind configured sources before any adapter or background client starts."""
        env = dict(os.environ)
        file_names = {name[:-5] for name in env if name.endswith("_FILE")}
        header_keys = service_keys | provider_keys
        configured = header_keys | provider_path_keys | {MASTER_KEY_ENV}
        unavailable = file_names - configured
        for name in configured:
            try:
                value = credential(
                    name, env.get(name), env.get(f"{name}_FILE"), http_header=name in header_keys
                )
            except InvalidSecretFile:
                if name in service_keys or name == MASTER_KEY_ENV:
                    raise
                unavailable.add(name)
            else:
                env[name] = value
        master = env.get(MASTER_KEY_ENV) or None
        if master:
            _fernet_from(master)
        return cls(master, MappingProxyType(env), frozenset(unavailable))

    @classmethod
    def from_environ(cls) -> ProviderKeyResolver:
        """Build a resolver from process environment.

        The master key is taken from :envvar:`LQ_AI_GATEWAY_MASTER_KEY`;
        :data:`None` when unset (which is fine when no provider uses
        the encrypted path).
        """

        return cls(
            master_key=os.environ.get(MASTER_KEY_ENV) or None,
            env=dict(os.environ),
        )

    def resolve(
        self,
        *,
        provider_name: str,
        api_key_env: str | None,
        api_key_encrypted: str | None,
    ) -> str:
        """Return the resolved plaintext key for one provider entry.

        Precedence:

        1. ``api_key_encrypted`` set → decrypt with the master key.
           Raises :class:`MasterKeyMissing` if the master key is unset
           or malformed; raises :class:`DecryptError` if the ciphertext
           doesn't decrypt under the configured master key.
        2. ``api_key_env`` set → look up that env var; ``""`` if unset.
           This is the existing path; preserved for backward
           compatibility per ADR 0011.
        3. Both unset → ``""`` (legitimately keyless provider).

        Mixing both ``api_key_encrypted`` and ``api_key_env`` on a
        single provider entry is a configuration error: the resolver
        prefers the encrypted path silently in that case, but the
        config loader's validator should refuse it upfront.
        """

        if api_key_encrypted:
            fernet = _fernet_from(self.master_key or "")
            try:
                return fernet.decrypt(api_key_encrypted.encode("ascii")).decode("utf-8")
            except InvalidToken as exc:
                raise DecryptError(
                    f"Provider {provider_name!r}: api_key_encrypted does not "
                    f"decrypt under {MASTER_KEY_ENV}. Wrong master key, or the "
                    f"token was generated with a different one."
                ) from exc
        if api_key_env:
            if api_key_env in self.unavailable:
                raise ValueError(f"{api_key_env}_FILE is unavailable in the startup configuration")
            return self.env.get(api_key_env, "")
        return ""


def _is_constant_time_equal(a: str, b: str) -> bool:
    """Constant-time string equality (re-export of secrets.compare_digest).

    Not used by the resolver itself, but exposed here so callers that
    compare resolved keys (e.g., the gateway-key check on inbound
    requests) can avoid timing leaks without importing :mod:`secrets`
    everywhere.
    """

    return secrets.compare_digest(a, b)
