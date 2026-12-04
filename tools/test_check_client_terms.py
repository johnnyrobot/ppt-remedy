"""Tests for tools/check_client_terms.py.

Every salt and term here is synthetic and made up at test time; no real term,
hash or salt appears. Stdlib only:

    python3 -m unittest discover -s tools -p 'test_*.py'
"""
from __future__ import annotations

import contextlib
import hashlib
import io
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import check_client_terms as G  # noqa: E402

SALT = "synthetic-test-salt"
TERMS = ("zorblax", "quintar vell")


def cfg(allowlist: frozenset[str] = frozenset()) -> G.Config:
    return G.Config(SALT, frozenset(G.term_hash(SALT, t) for t in TERMS), allowlist)


def env_for(c: G.Config, **extra: str) -> dict[str, str]:
    return {
        G.ENV_SALT: c.salt,
        G.ENV_HASHES: ",".join(sorted(c.hashes)),
        G.ENV_ALLOWLIST: ",".join(sorted(c.allowlist)) or G.EMPTY_ALLOWLIST,
        **extra,
    }


def lines_of(text: str) -> list[int]:
    return [n for n, _ in G.term_lines(cfg(), text)]


class MatchingTest(unittest.TestCase):
    def test_single_word_term_is_found_on_its_line(self):
        self.assertEqual(lines_of("first line\nsee the Zorblax corpus\nlast\n"), [2])

    def test_multi_word_phrase_matches_across_separators(self):
        text = (
            "Quintar Vell office\n"
            "path/quintar_vell/x.pptx\n"
            "quintar-vell.example\n"
            "QuintarVell handbook\n"
            "build_zorblax_negatives\n"
            "ZorblaxGroup profile\n"
        )
        self.assertEqual(lines_of(text), [1, 2, 3, 4, 5, 6])

    def test_partial_words_and_split_phrases_do_not_match(self):
        text = (
            "zorblaxian is a different word\n"
            "quintar alone is not the phrase\n"
            "quintar and vell are separated\n"
        )
        self.assertEqual(lines_of(text), [])

    def test_salt_changes_every_digest(self):
        self.assertNotEqual(G.term_hash(SALT, "zorblax"), G.term_hash("other", "zorblax"))

    def test_path_check_matches_terms_in_names(self):
        self.assertTrue(G.path_has_term(cfg(), "docs/zorblax-notes.md"))
        self.assertTrue(G.path_has_term(cfg(), "fixtures/QuintarVell/deck.py"))
        self.assertFalse(G.path_has_term(cfg(), "packages/ooxml/src/zip.ts"))


class RepoTestCase(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name) / "repo"
        self.outside = Path(self._tmp.name) / "outside"
        self.outside.mkdir()
        # Keep temp repos independent of the developer's git config.
        hermetic = {"GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1",
                    "XDG_CONFIG_HOME": os.devnull}
        self._saved = {k: os.environ.get(k) for k in hermetic}
        os.environ.update(hermetic)

    def tearDown(self):
        for k, v in self._saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self._tmp.cleanup()

    def repo(self, files: dict[str, bytes]) -> None:
        subprocess.run(["git", "init", "-q", str(self.root)], check=True)
        for rel, data in files.items():
            target = self.root / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        subprocess.run(["git", "-C", str(self.root), "add", "-A"], check=True)

    def run_main(self, argv: list[str], env: dict[str, str] | None = None,
                 stdin: str = "") -> tuple[int, str, str]:
        out, err = io.StringIO(), io.StringIO()
        old_stdin = sys.stdin
        sys.stdin = io.StringIO(stdin)
        try:
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                code = G.main(["--root", str(self.root), *argv], env=env or {})
        finally:
            sys.stdin = old_stdin
        return code, out.getvalue(), err.getvalue()


class CheckTest(RepoTestCase):
    def test_clean_repo_passes(self):
        self.repo({"README.md": b"a neutral readme\n"})
        self.assertEqual(self.run_main([], env_for(cfg()))[0], 0)

    def test_hit_fails_without_echoing_the_term(self):
        self.repo({"notes.md": b"ok\nthe Zorblax deck\n"})
        code, out, _ = self.run_main([], env_for(cfg()))
        self.assertEqual(code, 1)
        self.assertIn("notes.md:2:", out)
        self.assertNotIn("orblax", out.lower())

    def test_term_bearing_path_is_redacted_with_a_salted_digest(self):
        rel = "zorblax/readme.md"
        self.repo({rel: b"neutral\n", "zorblax/notes.md": b"zorblax\n"})
        code, out, _ = self.run_main([], env_for(cfg()))
        self.assertEqual(code, 1)
        self.assertIn(f"<redacted path {G.path_digest(SALT, rel)}>", out)
        self.assertNotIn(hashlib.sha256(rel.encode()).hexdigest()[:12], out)
        self.assertNotIn("orblax", out.lower())

    def test_allowlisted_line_passes_until_it_changes(self):
        line = "the Zorblax deck"
        allow = frozenset({G.line_hash(SALT, "notes.md", line)})
        self.repo({"notes.md": f"{line}\n".encode()})
        self.assertEqual(self.run_main([], env_for(cfg(allow)))[0], 0)
        (self.root / "notes.md").write_bytes(b"the Zorblax deck, edited\n")
        self.assertEqual(self.run_main([], env_for(cfg(allow)))[0], 1)

    def test_allowlist_is_bound_to_its_path(self):
        line = "the Zorblax deck"
        allow = frozenset({G.line_hash(SALT, "notes.md", line)})
        self.repo({"other.md": f"{line}\n".encode()})
        self.assertEqual(self.run_main([], env_for(cfg(allow)))[0], 1)

    def test_binary_files_are_skipped(self):
        self.repo({"deck.bin": b"\0zorblax\0"})
        self.assertEqual(self.run_main([], env_for(cfg()))[0], 0)


class MissingSecretsTest(RepoTestCase):
    def setUp(self):
        super().setUp()
        self.repo({"README.md": b"a neutral readme\n"})

    def test_required_and_missing_fails_naming_every_secret(self):
        code, out, _ = self.run_main([], {G.ENV_REQUIRED: "true"})
        self.assertEqual(code, 2)
        for name in G.SECRET_NAMES:
            self.assertIn(name, out)

    def test_required_and_one_missing_names_only_that_secret(self):
        env = env_for(cfg(), **{G.ENV_REQUIRED: "true"})
        del env[G.ENV_ALLOWLIST]
        code, out, _ = self.run_main([], env)
        self.assertEqual(code, 2)
        self.assertIn(G.ENV_ALLOWLIST, out)
        self.assertNotIn(G.ENV_SALT, out)

    def test_not_required_and_none_set_skips_with_notice(self):
        code, out, _ = self.run_main([], {G.ENV_REQUIRED: "false"})
        self.assertEqual(code, 0)
        self.assertIn("skipped", out)

    def test_local_run_with_no_env_skips(self):
        code, out, _ = self.run_main([], {})
        self.assertEqual(code, 0)
        self.assertIn("skipped", out)

    def test_fork_pr_in_actions_skips_with_notice_annotation(self):
        code, out, _ = self.run_main([], {"GITHUB_ACTIONS": "true", G.ENV_REQUIRED: "false"})
        self.assertEqual(code, 0)
        self.assertIn("::notice", out)

    def test_actions_run_without_the_flag_fails_closed(self):
        code, out, _ = self.run_main([], {"GITHUB_ACTIONS": "true"})
        self.assertEqual(code, 2)
        self.assertIn(G.ENV_SALT, out)

    def test_partial_env_fails_even_when_not_required(self):
        code, out, _ = self.run_main([], {G.ENV_SALT: SALT})
        self.assertEqual(code, 2)
        self.assertIn(G.ENV_HASHES, out)

    def test_malformed_digest_fails_closed(self):
        env = env_for(cfg())
        env[G.ENV_HASHES] = "not-a-digest"
        self.assertEqual(self.run_main([], env)[0], 2)


class MakeSecretsTest(RepoTestCase):
    @staticmethod
    def parse(out: str) -> dict[str, str]:
        return dict(line.split("=", 1) for line in out.splitlines())

    def test_round_trip_allowlists_current_hits_only(self):
        self.repo({"notes.md": b"the Zorblax deck\nneutral\n"})
        terms = self.outside / "terms.txt"
        terms.write_text("# synthetic\nzorblax\nquintar vell\n", encoding="utf-8")
        code, out, err = self.run_main(["make-secrets", str(terms)])
        self.assertEqual(code, 0)
        secrets_env = self.parse(out)
        self.assertEqual(set(secrets_env), set(G.SECRET_NAMES))
        self.assertNotIn("orblax", (out + err).lower())
        self.assertNotIn("quintar", (out + err).lower())
        self.assertEqual(len(secrets_env[G.ENV_HASHES].split(",")), 2)
        self.assertEqual(self.run_main([], secrets_env)[0], 0)
        (self.root / "new.md").write_bytes(b"a new zorblax line\n")
        subprocess.run(["git", "-C", str(self.root), "add", "-A"], check=True)
        self.assertEqual(self.run_main([], secrets_env)[0], 1)

    def test_fresh_salt_each_run(self):
        self.repo({"README.md": b"neutral\n"})
        a = self.parse(self.run_main(["make-secrets"], stdin="zorblax\n")[1])
        b = self.parse(self.run_main(["make-secrets"], stdin="zorblax\n")[1])
        self.assertNotEqual(a[G.ENV_SALT], b[G.ENV_SALT])
        self.assertEqual(a[G.ENV_ALLOWLIST], G.EMPTY_ALLOWLIST)

    def test_refuses_a_terms_file_inside_the_repo(self):
        self.repo({"README.md": b"neutral\n"})
        (self.root / "terms.txt").write_text("zorblax\n", encoding="utf-8")  # untracked
        code, out, err = self.run_main(["make-secrets", str(self.root / "terms.txt")])
        self.assertEqual(code, 2)
        self.assertEqual(out, "")
        self.assertIn("inside the repo", err)

    def test_rejects_terms_too_short_to_match_safely(self):
        self.repo({"README.md": b"neutral\n"})
        code, out, _ = self.run_main(["make-secrets"], stdin="zorblax\nC++\n")
        self.assertEqual(code, 2)
        self.assertEqual(out, "")

    def test_rejects_terms_longer_than_the_ngram_window(self):
        self.repo({"README.md": b"neutral\n"})
        code, _, err = self.run_main(["make-secrets"], stdin="one two three four\n")
        self.assertEqual(code, 2)
        self.assertIn("exceed", err)

    def test_rejects_empty_input(self):
        self.repo({"README.md": b"neutral\n"})
        self.assertEqual(self.run_main(["make-secrets"], stdin="\n# only comments\n")[0], 2)


if __name__ == "__main__":
    unittest.main()
