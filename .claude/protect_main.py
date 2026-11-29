"""PreToolUse hook: chroni gałąź main/master przed zmianami agenta.

Blokuje (permissionDecision=deny):
  * git commit/merge/rebase/cherry-pick/revert/am/reset, gdy bieżąca gałąź to main/master,
  * git push, gdy bieżąca gałąź jest chroniona albo refspec wskazuje main/master,
  * Edit/Write/NotebookEdit, gdy bieżąca gałąź jest chroniona,
  * mcp__github__merge_pull_request oraz zapisy plików GitHub MCP na main/master.

Wszystko inne przechodzi bez pytania. Hook nie używa niczego poza biblioteką standardową.
"""

import json
import re
import subprocess
import sys

PROTECTED = {"main", "master"}
WRITE_SUBCOMMANDS = {"commit", "merge", "rebase", "cherry-pick", "revert", "am", "reset"}
SEGMENT_SPLIT = re.compile(r"&&|\|\||[;|\n]")


def deny(reason: str) -> None:
    print(
        json.dumps(
            {
                "hookSpecificOutput": {
                    "hookEventName": "PreToolUse",
                    "permissionDecision": "deny",
                    "permissionDecisionReason": reason,
                }
            }
        )
    )
    sys.exit(0)


def current_branch(cwd: str | None) -> str:
    try:
        out = subprocess.run(
            ["git", "branch", "--show-current"],
            cwd=cwd or None,
            capture_output=True,
            text=True,
            timeout=3,
            check=False,
        )
        return out.stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def git_subcommand(tokens: list[str]) -> tuple[str, list[str]] | None:
    """Zwraca (podkomendę git, jej argumenty) lub None, gdy segment to nie git."""
    if "git" not in tokens:
        return None
    rest = tokens[tokens.index("git") + 1 :]
    i = 0
    while i < len(rest) and rest[i].startswith("-"):
        i += 2 if rest[i] in {"-C", "-c", "--git-dir", "--work-tree"} else 1
    if i >= len(rest):
        return None
    return rest[i], rest[i + 1 :]


def targets_protected(args: list[str]) -> bool:
    for arg in args:
        if arg.startswith("-"):
            continue
        # "main", "HEAD:main", "feature:refs/heads/main", "+main"
        ref = arg.lstrip("+").split(":")[-1]
        if ref.removeprefix("refs/heads/") in PROTECTED:
            return True
    return False


def check_shell(command: str, branch: str) -> None:
    on_protected = branch in PROTECTED
    for segment in SEGMENT_SPLIT.split(command):
        tokens = segment.replace('"', " ").replace("'", " ").split()
        parsed = git_subcommand(tokens)
        if parsed is None:
            continue
        sub, args = parsed
        if sub in {"checkout", "switch"} and not any(a in {"-b", "-B", "-c", "-C"} for a in args):
            if targets_protected(args):
                on_protected = True
            continue
        if sub in {"checkout", "switch"}:  # tworzenie nowej gałęzi
            on_protected = False
            continue
        if sub in WRITE_SUBCOMMANDS and on_protected:
            deny(
                f"git {sub} na gałęzi main/master jest zablokowany. "
                "Utwórz gałąź roboczą (git checkout -b <nazwa>) i pracuj na niej."
            )
        if sub == "push" and (on_protected or targets_protected(args)):
            deny(
                "git push na main/master jest zablokowany. "
                "Wypchnij gałąź roboczą: git push -u origin <nazwa-gałęzi>."
            )


def main() -> None:
    try:
        payload = json.load(sys.stdin)
    except json.JSONDecodeError:
        return
    tool = payload.get("tool_name", "")
    tool_input = payload.get("tool_input") or {}
    cwd = payload.get("cwd")

    if tool in {"Bash", "PowerShell"}:
        check_shell(tool_input.get("command", ""), current_branch(cwd))
    elif tool in {"Edit", "Write", "NotebookEdit"}:
        if current_branch(cwd) in PROTECTED:
            deny(
                "Edycje na main/master są zablokowane. "
                "Utwórz gałąź roboczą (git checkout -b <nazwa>) i edytuj na niej."
            )
    elif tool == "mcp__github__merge_pull_request":
        deny("Scalanie PR (zmiana main) wymaga człowieka — zrób to w GitHubie.")
    elif tool in {
        "mcp__github__push_files",
        "mcp__github__create_or_update_file",
        "mcp__github__delete_file",
    }:
        if str(tool_input.get("branch", "")).removeprefix("refs/heads/") in PROTECTED:
            deny("Zapis na main/master przez GitHub MCP jest zablokowany. Użyj gałęzi roboczej.")


if __name__ == "__main__":
    main()
