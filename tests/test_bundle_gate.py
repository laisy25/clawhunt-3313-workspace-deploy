# -*- coding: utf-8 -*-
"""验收 5：首屏 JS 体积闸门。用真实 node 脚本跑合成产物，验证「超预算必须非零退出」。"""

from __future__ import annotations

import base64
import gzip
import json
import os
import subprocess
from pathlib import Path

import pytest

from conftest import BUNDLE_GATE, REPO

NODE = os.environ.get("NODE_EXE") or "node"


def make_dist(tmp_path: Path, files: dict[str, str], entry: str = "/assets/main.js") -> Path:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True, exist_ok=True)
    for name, content in files.items():
        target = dist / name.lstrip("/")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8", newline="\n")
    (dist / "index.html").write_text(
        "<!doctype html><html><body><div id=\"root\"></div>"
        f'<script type="module" src="{entry}"></script></body></html>',
        encoding="utf-8",
        newline="\n",
    )
    return dist


def run_gate(*args: str, cwd: Path | None = None) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [NODE, str(BUNDLE_GATE), *args],
        cwd=str(cwd or REPO),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
    )


def test_small_bundle_passes(tmp_path):
    dist = make_dist(tmp_path, {"/assets/main.js": "console.log('hi');\n"})
    proc = run_gate("--dist", str(dist), "--budget-kb", "350")
    assert proc.returncode == 0, proc.stderr
    assert "通过" in proc.stdout


def test_oversized_bundle_exits_nonzero(tmp_path):
    # 随机内容的 base64 几乎不可压缩：gzip 后也在 900 KB 量级
    blob = base64.b64encode(os.urandom(900_000)).decode("ascii")
    dist = make_dist(tmp_path, {"/assets/main.js": f"window.BIG='{blob}';\n"})
    proc = run_gate("--dist", str(dist), "--budget-kb", "350")
    assert proc.returncode == 1, f"超预算必须以 1 退出，实际 {proc.returncode}: {proc.stdout}"
    assert "超预算" in proc.stderr
    assert "350" in proc.stderr


def test_missing_index_exits_two(tmp_path):
    (tmp_path / "dist").mkdir()
    proc = run_gate("--dist", str(tmp_path / "dist"))
    assert proc.returncode == 2
    assert "index.html" in proc.stderr


def test_missing_entry_script_exits_two(tmp_path):
    dist = make_dist(tmp_path, {"/assets/main.js": "x"})
    (dist / "assets" / "main.js").unlink()
    proc = run_gate("--dist", str(dist))
    assert proc.returncode == 2
    assert "入口脚本" in proc.stderr


def test_budget_flag_is_respected(tmp_path):
    dist = make_dist(tmp_path, {"/assets/main.js": "a" * 4096})
    proc = run_gate("--dist", str(dist), "--json")
    actual = json.loads(proc.stdout)["total_gzip_bytes"]
    # 预算以 KB 传入，这里按实际 gzip 字节数上下各取一个边界
    generous = (actual + 1024) / 1024
    tight = (actual - 1) / 1024
    assert run_gate("--dist", str(dist), "--budget-kb", f"{generous:.6f}").returncode == 0
    assert run_gate("--dist", str(dist), "--budget-kb", f"{tight:.6f}").returncode == 1


def test_json_output_is_machine_readable(tmp_path):
    dist = make_dist(tmp_path, {"/assets/main.js": "console.log(1);\n"})
    proc = run_gate("--dist", str(dist), "--json")
    assert proc.returncode == 0
    payload = json.loads(proc.stdout)
    assert payload["status"] == "PASS"
    assert payload["budget_kb"] == 350
    assert payload["files"][0]["file"] == "assets/main.js"
    assert payload["total_gzip_bytes"] > 0
    # gzip 有固定头部开销，小文件压缩后可能比原文略大，只要求量级合理
    assert payload["total_gzip_bytes"] <= payload["total_raw_bytes"] + 64


def test_gzip_measurement_matches_reference(tmp_path):
    payload = ("export const pad = 1;\n" + "console.log('x');\n" * 2000).encode("utf-8")
    dist = make_dist(tmp_path, {"/assets/main.js": payload.decode("utf-8")})
    proc = run_gate("--dist", str(dist), "--json")
    reported = json.loads(proc.stdout)["files"][0]["gzip"]
    expected = len(gzip.compress(payload, 9))
    # node 与 python 都用 zlib level 9，长度应一致；留 2 字节余量防止 gzip 头差异
    assert abs(reported - expected) <= 2, f"node={reported} python={expected}"


def test_static_import_chain_is_counted(tmp_path):
    dist = make_dist(
        tmp_path,
        {
            "/assets/main.js": 'import "./vendor.js";\nconsole.log(1);\n',
            "/assets/vendor.js": "export const v = 1;\n" * 500,
            "/assets/lazy.js": "export const lazy = 2;\n" * 500,
        },
    )
    proc = run_gate("--dist", str(dist), "--json")
    payload = json.loads(proc.stdout)
    names = {item["file"] for item in payload["files"]}
    assert names == {"assets/main.js", "assets/vendor.js"}, names


def test_dynamic_import_is_not_counted(tmp_path):
    dist = make_dist(
        tmp_path,
        {
            "/assets/main.js": 'const m = () => import("./lazy.js");\nconsole.log(m);\n',
            "/assets/lazy.js": "export const lazy = 2;\n" * 500,
        },
    )
    proc = run_gate("--dist", str(dist), "--json")
    names = {item["file"] for item in json.loads(proc.stdout)["files"]}
    assert names == {"assets/main.js"}


def test_real_build_is_within_budget():
    dist = REPO / "dist"
    if not (dist / "index.html").is_file():
        pytest.fail("先运行 npm run build（CI 的构建步骤在 pytest 之前）")
    proc = run_gate("--dist", str(dist), "--json")
    payload = json.loads(proc.stdout)
    assert proc.returncode == 0, proc.stderr
    assert payload["total_gzip_kb"] <= 350
    # 真实产物也应该有可核查的具体数值（不是空跑）
    assert payload["total_gzip_kb"] > 10
