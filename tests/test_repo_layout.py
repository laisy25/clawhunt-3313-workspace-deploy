# -*- coding: utf-8 -*-
"""交付物完整性：文件齐全、行尾 LF、没有外部 CDN、README 覆盖环境变量与部署步骤。"""

from __future__ import annotations

import json
import re

from conftest import REPO

REQUIRED_FILES = [
    "Dockerfile",
    ".dockerignore",
    "nginx/nginx.conf",
    "docker/entrypoint.sh",
    ".github/workflows/ci.yml",
    "scripts/check-bundle-size.mjs",
    "scripts/check-image-size.sh",
    "scripts/e2e-smoke.mjs",
    "index.html",
    "package.json",
    "package-lock.json",
    "vite.config.ts",
    "tsconfig.json",
    "README.md",
    "pytest.ini",
    "public/config.js",
    "src/main.tsx",
    "src/lib/runtime-config.ts",
    "e2e/api-echo.conf",
]

LF_ONLY_FILES = [
    "Dockerfile",
    "nginx/nginx.conf",
    "docker/entrypoint.sh",
    ".github/workflows/ci.yml",
    ".dockerignore",
    "scripts/check-image-size.sh",
]


def test_required_files_exist():
    missing = [name for name in REQUIRED_FILES if not (REPO / name).is_file()]
    assert missing == [], f"缺少交付文件：{missing}"


def test_scripts_and_configs_use_lf():
    """容器里是 /bin/sh 与 nginx，CRLF 会让 shebang 变成 /bin/sh\\r 直接起不来。"""
    with_crlf = []
    for name in LF_ONLY_FILES:
        raw = (REPO / name).read_bytes()
        if b"\r\n" in raw:
            with_crlf.append(name)
    assert with_crlf == [], f"这些文件是 CRLF，容器里会出问题：{with_crlf}"


def test_entrypoint_shebang_and_strict_mode():
    text = (REPO / "docker/entrypoint.sh").read_text(encoding="utf-8")
    assert text.startswith("#!/bin/sh\n")
    assert "set -eu" in text
    assert 'exec "$@"' in text


def test_index_loads_config_before_app_script():
    html = (REPO / "index.html").read_text(encoding="utf-8")
    assert html.index("/config.js") < html.index("/src/main.tsx")


def test_no_external_cdn_or_fonts():
    """合规要求：字体与静态资源本地托管，不引用任何外部 CDN。"""
    targets = [
        REPO / "index.html",
        REPO / "src/styles.css",
        REPO / "public/config.js",
        REPO / "src/main.tsx",
    ]
    offenders = []
    for path in targets:
        text = path.read_text(encoding="utf-8")
        for match in re.finditer(r"https?://[^\s\"'()]+", text):
            offenders.append(f"{path.name}: {match.group(0)}")
    assert offenders == [], f"发现外部资源引用：{offenders}"


def test_package_json_scripts_cover_pipeline():
    pkg = json.loads((REPO / "package.json").read_text(encoding="utf-8"))
    scripts = pkg["scripts"]
    for name in ("lint", "typecheck", "test", "build", "gate:bundle", "e2e"):
        assert name in scripts, f"package.json 缺少脚本 {name}"
    assert "react" in pkg["dependencies"]
    assert "react-dom" in pkg["dependencies"]


def test_browser_code_does_not_read_process_env():
    """浏览器里没有 process，构建期常量必须走 vite define。"""
    offenders = []
    for path in (REPO / "src").rglob("*.ts*"):
        text = path.read_text(encoding="utf-8")
        if "process.env" in text:
            offenders.append(path.name)
    assert offenders == [], f"前端代码直接读了 process.env：{offenders}"


def test_vite_build_uses_relative_base():
    conf = (REPO / "vite.config.ts").read_text(encoding="utf-8")
    assert "base: './'" in conf
    assert "__APP_VERSION__" in conf
    assert "__BUILD_TIME__" in conf


def test_placeholder_config_matches_runtime_keys():
    placeholder = (REPO / "public/config.js").read_text(encoding="utf-8")
    keys = set(re.findall(r"^\s{2}([A-Za-z_][A-Za-z0-9_]*):", placeholder, re.MULTILINE))
    assert keys == {"apiBase", "basePath", "idleTimeoutMinutes", "telemetryEnabled"}


def test_readme_documents_every_env_var():
    readme = (REPO / "README.md").read_text(encoding="utf-8")
    for env in (
        "APP_API_BASE",
        "APP_BASE_PATH",
        "APP_IDLE_TIMEOUT_MINUTES",
        "APP_TELEMETRY_ENABLED",
        "API_UPSTREAM",
    ):
        assert env in readme, f"README 没写 {env}"
    for command in ("docker build", "docker run", "python -m pytest", "npm run build", "healthz"):
        assert command in readme, f"README 缺少 {command}"


def test_readme_has_acceptance_mapping():
    readme = (REPO / "README.md").read_text(encoding="utf-8")
    assert "验收对照" in readme
    for idx in range(1, 6):
        assert f"| {idx}. " in readme, f"验收对照表缺少第 {idx} 条"


def test_no_customer_names_or_real_data():
    """只用虚构数据：不出现客户名称，交付代码里不出现真实企业/个人信息样式的内容。"""
    readme = (REPO / "README.md").read_text(encoding="utf-8")
    assert "客户名称" not in readme
    shipped = [REPO / "public" / "config.js", *sorted((REPO / "src" / "lib").glob("*.ts"))]
    for path in shipped:
        text = path.read_text(encoding="utf-8")
        assert "@qq.com" not in text and "13800138000" not in text
        assert "example.com" not in text, f"{path.name} 不该带示例域名（示例只在测试与文档里）"
