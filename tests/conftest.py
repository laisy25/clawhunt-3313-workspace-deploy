# -*- coding: utf-8 -*-
"""pytest 公共夹具：把容器启动脚本放到真实 shell 里跑，而不是只做文本断言。

本机（Windows）用 Git 自带的 bash，CI（ubuntu-latest）用系统 bash；
两者跑的是同一个 docker/entrypoint.sh，和容器里 /bin/sh 的语义一致（POSIX sh 子集）。
"""

from __future__ import annotations

import os
import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[1]
ENTRYPOINT = REPO / "docker" / "entrypoint.sh"
NGINX_CONF = REPO / "nginx" / "nginx.conf"
DOCKERFILE = REPO / "Dockerfile"
WORKFLOW = REPO / ".github" / "workflows" / "ci.yml"
BUNDLE_GATE = REPO / "scripts" / "check-bundle-size.mjs"
IMAGE_GATE = REPO / "scripts" / "check-image-size.sh"

APP_KEYS = (
    "APP_API_BASE",
    "APP_BASE_PATH",
    "APP_IDLE_TIMEOUT_MINUTES",
    "APP_TELEMETRY_ENABLED",
    "APP_SECRET_TOKEN",
    "APP_DEBUG",
    "API_UPSTREAM",
    "DATABASE_URL",
)


def _find_bash() -> str | None:
    candidates = [
        os.environ.get("BASH_EXE"),
        shutil.which("bash"),
        r"C:\Program Files\Git\bin\bash.exe",
        r"C:\Program Files (x86)\Git\bin\bash.exe",
        "/bin/bash",
        "/usr/bin/bash",
    ]
    for candidate in candidates:
        if candidate and Path(candidate).is_file():
            return str(candidate)
    return None


BASH = _find_bash()


@pytest.fixture(scope="session")
def bash() -> str:
    if not BASH:
        pytest.fail("找不到 bash：容器启动脚本必须在真实 shell 里实跑，不做文本模拟")
    return BASH


@dataclass
class EntryRun:
    """一次 entrypoint 实跑的结果。"""

    rc: int
    stdout: str
    stderr: str
    html: Path
    snippets: Path

    @property
    def config_text(self) -> str:
        return (self.html / "config.js").read_text(encoding="utf-8")

    @property
    def index_text(self) -> str:
        return (self.html / "index.html").read_text(encoding="utf-8")

    def snippet(self, name: str) -> str:
        return (self.snippets / name).read_text(encoding="utf-8")

    @property
    def csp(self) -> str:
        for line in self.snippet("security-headers.conf").splitlines():
            if "Content-Security-Policy" in line:
                return line
        raise AssertionError("security-headers.conf 里没有 CSP")


def base_env(tmp_path: Path) -> dict[str, str]:
    env = {
        key: value
        for key, value in os.environ.items()
        if key not in APP_KEYS and not key.startswith("APP_")
    }
    env.update(
        {
            "HTML_DIR": str(tmp_path / "html"),
            "SNIPPET_DIR": str(tmp_path / "snippets"),
            "CONFIG_FILE": str(tmp_path / "html" / "config.js"),
            "SECURITY_FILE": str(tmp_path / "snippets" / "security-headers.conf"),
            "UPSTREAM_FILE": str(tmp_path / "snippets" / "api-upstream.conf"),
            "PREFIX_FILE": str(tmp_path / "snippets" / "prefix-rewrite.conf"),
            # 中文日志在 GBK 控制台下会炸，脚本本身按 UTF-8 输出，这里显式指定
            "LC_ALL": "C.UTF-8",
            "LANG": "C.UTF-8",
        }
    )
    return env


MINIMAL_INDEX = """<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <title>会员空间工作台</title>
    <script src="/config.js"></script>
    <script type="module" src="./assets/index-abc123.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>
"""


def run_entrypoint(
    bash: str,
    tmp_path: Path,
    env_extra: dict[str, str] | None = None,
    index_html: str | None = MINIMAL_INDEX,
    cmd: tuple[str, ...] = ("true",),
    prepare=None,
) -> EntryRun:
    html = tmp_path / "html"
    html.mkdir(exist_ok=True)
    (tmp_path / "snippets").mkdir(exist_ok=True)
    if index_html is not None:
        (html / "index.html").write_text(index_html, encoding="utf-8", newline="\n")
    env = base_env(tmp_path)
    if env_extra:
        env.update(env_extra)
    if prepare is not None:
        prepare(html, tmp_path / "snippets")
    proc = subprocess.run(
        [bash, str(ENTRYPOINT), *cmd],
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
    )
    return EntryRun(
        rc=proc.returncode,
        stdout=proc.stdout or "",
        stderr=proc.stderr or "",
        html=html,
        snippets=tmp_path / "snippets",
    )


def config_pairs(text: str) -> dict[str, str]:
    """从 config.js 里抠出顶层键值（用于断言白名单与内容）。"""
    pairs: dict[str, str] = {}
    for line in text.splitlines():
        stripped = line.strip().rstrip(",")
        if ":" not in stripped or stripped.startswith(("*", "//", "/*")):
            continue
        key, _, value = stripped.partition(":")
        key = key.strip()
        if not key or key.startswith("window"):
            continue
        pairs[key] = value.strip()
    return pairs


def location_blocks(conf: str) -> list[tuple[str, str]]:
    """粗粒度切出 nginx location 块（按大括号配对），用于检查每个 location 的头/l 缓存策略。"""
    blocks: list[tuple[str, str]] = []
    lines = conf.splitlines()
    for idx, line in enumerate(lines):
        stripped = line.strip()
        if not stripped.startswith("location"):
            continue
        depth = 0
        body: list[str] = []
        started = False
        for follow in lines[idx:]:
            depth += follow.count("{") - follow.count("}")
            if not started and "{" in follow:
                started = True
                if depth > 0:
                    body.append(follow.strip())
                    continue
            if started:
                body.append(follow.strip())
            if started and depth == 0:
                break
        blocks.append((stripped, "\n".join(body)))
    return blocks
