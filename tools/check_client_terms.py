#!/usr/bin/env python3
"""Fail when a tracked file or path contains a client or sector identifier.

ppt-remedy is a general PowerPoint accessibility tool, so the tree must not
name a customer or frame the product around one sector. Nothing about the
guarded terms is committed: not the terms, not their hashes, not the salt.
All three inputs come from environment variables (GitHub Actions secrets in CI):

    CLIENT_TERMS_SALT       random salt
    CLIENT_TERMS_HASHES     comma-separated term_hash() digests of the terms
    CLIENT_TERMS_ALLOWLIST  comma-separated line_hash() digests of grandfathered
                            lines, or "none"

Terms are matched as normalized, lowercased word n-grams (1-3 words). Generate
all three values with ``make-secrets`` (see CLAUDE.md).

When the variables are missing, the guard fails if CLIENT_TERMS_REQUIRED is
"true" (CI on main and same-repo PRs) and otherwise prints a notice and skips
(fork PRs, local runs). Stdlib only.
"""
from __future__ import annotations

import argparse
import hashlib
import os
import re
import secrets
import subprocess
import sys
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

ENV_SALT = "CLIENT_TERMS_SALT"
ENV_HASHES = "CLIENT_TERMS_HASHES"
ENV_ALLOWLIST = "CLIENT_TERMS_ALLOWLIST"
ENV_REQUIRED = "CLIENT_TERMS_REQUIRED"
SECRET_NAMES = (ENV_SALT, ENV_HASHES, ENV_ALLOWLIST)
EMPTY_ALLOWLIST = "none"  # GitHub secrets cannot be empty
MAX_NGRAM = 3
MIN_TERM_CHARS = 3
SECRET_LIMIT = 48 * 1024  # GitHub's per-secret size limit, in bytes

_WORD = re.compile(r"[a-z0-9]+")
_CAMEL_WORD = re.compile(r"[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|[0-9]+")
_HEX64 = re.compile(r"[0-9a-f]{64}")


@dataclass(frozen=True)
class Config:
    salt: str
    hashes: frozenset[str]
    allowlist: frozenset[str]


def normalize(term: str) -> str:
    return " ".join(_WORD.findall(term.lower()))


def term_hash(salt: str, term: str) -> str:
    """Hash a term the way the guard matches it (normalized, space-joined)."""
    return hashlib.sha256(f"{salt}:term:{normalize(term)}".encode("utf-8")).hexdigest()


def line_hash(salt: str, path: str, line: str) -> str:
    """Hash a (path, stripped line) pair for the grandfathered allow-list."""
    return hashlib.sha256(f"{salt}:line:{path}\n{line.strip()}".encode("utf-8")).hexdigest()


def path_digest(salt: str, path: str) -> str:
    """Short salted digest that reports a term-bearing path without printing it.
    Salted so that hashing `git ls-files` cannot reveal which path it is."""
    return hashlib.sha256(f"{salt}:path:{path}".encode("utf-8")).hexdigest()[:12]


def _ngram_hashes(salt: str, words: list[str]) -> set[str]:
    out: set[str] = set()
    for n in range(1, MAX_NGRAM + 1):
        for i in range(len(words) - n + 1):
            out.add(term_hash(salt, " ".join(words[i:i + n])))
    return out


def _text_ngram_hashes(salt: str, line: str) -> set[str]:
    """N-gram hashes of a line, tokenized twice: on non-alphanumerics, and
    additionally splitting camelCase/ACRONYMWord so joined words match too."""
    plain = _WORD.findall(line.lower())
    camel = [w.lower() for w in _CAMEL_WORD.findall(line)]
    return _ngram_hashes(salt, plain) | _ngram_hashes(salt, camel)


def path_has_term(cfg: Config, path: str) -> bool:
    return bool(_text_ngram_hashes(cfg.salt, path) & cfg.hashes)


def term_lines(cfg: Config, text: str) -> list[tuple[int, str]]:
    """(1-based line number, line) for every line containing a term."""
    return [
        (lineno, line)
        for lineno, line in enumerate(text.splitlines(), start=1)
        if _text_ngram_hashes(cfg.salt, line) & cfg.hashes
    ]


def _parse_digests(name: str, raw: str) -> frozenset[str]:
    if raw.strip().lower() == EMPTY_ALLOWLIST:
        return frozenset()
    items = [x.strip() for x in raw.replace("\n", ",").split(",") if x.strip()]
    bad = [x for x in items if not _HEX64.fullmatch(x)]
    if bad:
        raise ValueError(f"{name} has {len(bad)} malformed digest(s)")
    return frozenset(items)


def load_config(env: Mapping[str, str]) -> tuple[Config | None, list[str]]:
    """Return (config, missing secret names). Raises ValueError if malformed."""
    missing = [name for name in SECRET_NAMES if not env.get(name, "").strip()]
    if missing:
        return None, missing
    hashes = _parse_digests(ENV_HASHES, env[ENV_HASHES])
    if not hashes:
        raise ValueError(f"{ENV_HASHES} contains no digests")
    return Config(env[ENV_SALT].strip(), hashes,
                  _parse_digests(ENV_ALLOWLIST, env[ENV_ALLOWLIST])), []


def _git_env() -> dict[str, str]:
    # ls-files needs no user config, and the agent sandbox denies reading the
    # home folder's git files, so ignore global, system and XDG config.
    return {**os.environ, "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1",
            "XDG_CONFIG_HOME": os.devnull}


def _tracked_files(root: Path) -> list[str]:
    out = subprocess.run(
        ["git", "-C", str(root), "ls-files", "-z"],
        check=True, capture_output=True, env=_git_env(),
    ).stdout
    return [p for p in out.decode("utf-8").split("\0") if p]


def _is_binary(data: bytes) -> bool:
    return b"\0" in data[:8192]


def scan(cfg: Config, root: Path) -> tuple[list[str], list[tuple[str, str]]]:
    """Return (path hits, [(line_hash digest, "path:line")] for every line hit).
    Term-bearing paths are already redacted; the allow-list is not applied."""
    path_hits: list[str] = []
    line_hits: list[tuple[str, str]] = []
    for rel in _tracked_files(root):
        shown = rel
        if path_has_term(cfg, rel):
            # The path itself would echo the term, so report only its digest.
            shown = f"<redacted path {path_digest(cfg.salt, rel)}>"
            path_hits.append(f"path {shown}: tracked path contains a client identifier")
        try:
            data = (root / rel).read_bytes()
        except (FileNotFoundError, IsADirectoryError):
            continue  # deleted in the work tree, or a submodule
        if _is_binary(data):
            continue
        text = data.decode("utf-8", errors="replace")
        for lineno, line in term_lines(cfg, text):
            line_hits.append((line_hash(cfg.salt, rel, line), f"{shown}:{lineno}"))
    return path_hits, line_hits


def _notice(message: str, env: Mapping[str, str]) -> None:
    if env.get("GITHUB_ACTIONS") == "true":
        print(f"::notice title=client-term guard::{message}")
    else:
        print(f"check_client_terms: {message}")


def check(root: Path, env: Mapping[str, str]) -> int:
    try:
        cfg, missing = load_config(env)
    except ValueError as exc:
        print(f"check_client_terms: {exc}; refusing to pass.")
        return 2
    if cfg is None:
        # CI sets CLIENT_TERMS_REQUIRED; if a workflow forgets it, any GitHub
        # Actions run still fails closed.
        flag = env.get(ENV_REQUIRED, "").strip().lower()
        required = flag == "true" if flag else env.get("GITHUB_ACTIONS") == "true"
        partial = len(missing) < len(SECRET_NAMES)
        if required or partial:
            print(f"check_client_terms: missing secret(s): {', '.join(missing)}. "
                  "Set them as GitHub Actions secrets (see CLAUDE.md, make-secrets); "
                  "refusing to pass.")
            return 2
        _notice("skipped: CLIENT_TERMS_* secrets are not available "
                "(fork PR or local run without the env vars).", env)
        return 0

    path_hits, line_hits = scan(cfg, root)
    problems = path_hits + [
        f"{where}: line contains a client identifier"
        for digest, where in line_hits if digest not in cfg.allowlist
    ]
    for problem in problems:
        print(problem)
    if problems:
        # Never print the matched text: CI logs of a public repo are public.
        print(f"\n{len(problems)} client-identifier hit(s). Replace them with "
              "neutral or synthetic text.")
        return 1
    print(f"check_client_terms: clean ({len(line_hits)} allow-listed hit(s)).")
    return 0


def _read_terms(source: str | None, root: Path) -> list[str]:
    if source in (None, "-"):
        raw = sys.stdin.read()
    else:
        path = Path(source).resolve()
        if path.is_relative_to(root.resolve()):
            raise ValueError("the terms file is inside the repo; keep it outside")
        raw = path.read_text(encoding="utf-8")
    terms = []
    for line in raw.splitlines():
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        if len(normalize(line).replace(" ", "")) < MIN_TERM_CHARS:
            # Non-ASCII-only or very short terms would never match, or would
            # match (and allow-list) almost every line.
            raise ValueError(f"a term normalizes to fewer than {MIN_TERM_CHARS} "
                             "ASCII letters/digits; spell it out")
        terms.append(line)
    return terms


def make_secrets(source: str | None, root: Path) -> int:
    """Print dotenv lines for the three secrets. Never prints a term."""
    try:
        terms = _read_terms(source, root)
    except (OSError, ValueError) as exc:
        print(f"make-secrets: {exc}", file=sys.stderr)
        return 2
    if not terms:
        print("make-secrets: no terms given", file=sys.stderr)
        return 2
    too_long = sum(1 for t in terms if len(normalize(t).split()) > MAX_NGRAM)
    if too_long:
        print(f"make-secrets: {too_long} term(s) exceed {MAX_NGRAM} words and "
              "can never match; shorten them.", file=sys.stderr)
        return 2

    salt = secrets.token_hex(32)
    cfg = Config(salt, frozenset(term_hash(salt, t) for t in terms), frozenset())
    path_hits, line_hits = scan(cfg, root)
    allow = sorted({digest for digest, _ in line_hits})
    values = {
        ENV_SALT: salt,
        ENV_HASHES: ",".join(sorted(cfg.hashes)),
        ENV_ALLOWLIST: ",".join(allow) or EMPTY_ALLOWLIST,
    }
    oversized = [name for name, value in values.items() if len(value) > SECRET_LIMIT]
    if oversized:
        print(f"make-secrets: {', '.join(oversized)} exceed(s) GitHub's 48 KB secret "
              "limit; reword hits before generating.", file=sys.stderr)
        return 2
    for name, value in values.items():
        print(f"{name}={value}")
    print(f"make-secrets: {len(cfg.hashes)} term hash(es), {len(allow)} "
          f"allow-listed line(s), {len(path_hits)} path hit(s) that cannot be "
          "allow-listed.", file=sys.stderr)
    return 0


def main(argv: list[str] | None = None, env: Mapping[str, str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--root", type=Path, default=Path.cwd(),
                    help="git work tree to scan (default: cwd)")
    sub = ap.add_subparsers(dest="command")
    sub.add_parser("check", help="scan the tree (default)")
    mk = sub.add_parser("make-secrets",
                        help="generate the three secret values from a terms list")
    mk.add_argument("terms", nargs="?",
                    help="file with one term per line, outside the repo (default: stdin)")
    args = ap.parse_args(argv)
    env = os.environ if env is None else env
    if args.command == "make-secrets":
        return make_secrets(args.terms, args.root)
    return check(args.root, env)


if __name__ == "__main__":
    raise SystemExit(main())
