# -*- coding: utf-8 -*-
"""Dockerfile 的验收断言（验收 1 的静态侧）：多阶段、基础镜像、非 root、体积相关。"""

from __future__ import annotations

import re

from conftest import DOCKERFILE, REPO

TEXT = DOCKERFILE.read_text(encoding="utf-8")
LINES = TEXT.splitlines()


def stage(name: str) -> str:
    match = re.search(rf"^FROM\s+.*\bAS\s+{name}\s*$", TEXT, re.MULTILINE)
    assert match, f"Dockerfile 里没有名为 {name} 的构建阶段"
    start = match.end()
    nxt = re.search(r"^FROM\s+", TEXT[start:], re.MULTILINE)
    return TEXT[start : start + nxt.start()] if nxt else TEXT[start:]


def test_multi_stage_with_expected_base_images():
    assert "ARG NODE_IMAGE=node:20-alpine" in TEXT
    assert "ARG NGINX_IMAGE=nginx:1.27-alpine" in TEXT
    assert TEXT.count("\nFROM ") >= 2


def test_build_stage_runs_build_and_bundle_gate():
    build = stage("build")
    assert "npm ci" in build
    assert "npm run build" in build
    assert "check-bundle-size.mjs" in build
    assert "--budget-kb 350" in build


def test_runtime_stage_does_not_install_node_dependencies():
    runtime = stage("runtime")
    assert "npm ci" not in runtime
    assert "npm install" not in runtime
    assert "node_modules" not in runtime


def test_runtime_copy_only_dist_and_nginx_assets():
    runtime = stage("runtime")
    copies = [line for line in runtime.splitlines() if line.strip().upper().startswith("COPY")]
    assert any("--from=build" in line and "/app/dist/" in line for line in copies)
    assert any("nginx/nginx.conf" in line for line in copies)
    assert any("entrypoint.sh" in line for line in copies)


def test_runs_as_non_root_user():
    runtime = stage("runtime")
    user_lines = [line for line in runtime.splitlines() if re.match(r"^USER\s+", line.strip())]
    assert user_lines, "运行阶段没有 USER 指令（会以 root 跑 nginx）"
    assert "USER 10001:10001" in runtime
    assert "adduser -u 10001" in runtime


def test_entrypoint_and_cmd_are_wired():
    runtime = stage("runtime")
    assert 'ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]' in runtime
    assert 'CMD ["nginx", "-g", "daemon off;"]' in runtime
    assert "STOPSIGNAL SIGQUIT" in runtime


def test_exposes_unprivileged_port_and_healthcheck():
    runtime = stage("runtime")
    assert "EXPOSE 8080" in runtime
    assert "HEALTHCHECK" in runtime
    assert "http://127.0.0.1:8080/healthz" in runtime


def test_build_info_build_args_declared():
    for arg in ("APP_VERSION", "BUILD_TIME", "APP_COMMIT"):
        assert f"ARG {arg}=" in TEXT


def test_default_runtime_env_is_same_origin():
    runtime = stage("runtime")
    assert "APP_API_BASE=/api" in runtime
    assert "APP_BASE_PATH=/" in runtime
    assert "APP_TELEMETRY_ENABLED=false" in runtime
    assert "APP_IDLE_TIMEOUT_MINUTES=30" in runtime


def test_dockerignore_keeps_context_small():
    ignore = (REPO / ".dockerignore").read_text(encoding="utf-8")
    for entry in ("node_modules", "dist", "tests", "evidence"):
        assert entry in ignore


SLIM = REPO / "Dockerfile.slim"


def test_slim_variant_keeps_same_runtime_assets():
    """严格 60 MB 变体：alpine 基础 + nginx 1.27 二进制，但 nginx.conf / entrypoint / dist 与主线一致。"""
    text = SLIM.read_text(encoding="utf-8")
    assert "FROM ${ALPINE_IMAGE} AS runtime" in text
    assert "COPY --from=nginx-dist /usr/sbin/nginx /usr/sbin/nginx" in text
    assert "nginx/nginx.conf" in text and "docker/entrypoint.sh" in text
    assert "USER 10001:10001" in text
    runtime = text.split("FROM ${ALPINE_IMAGE}", 1)[1]
    assert "npm ci" not in runtime


def test_slim_variant_fails_fast_on_missing_shared_libs():
    text = SLIM.read_text(encoding="utf-8")
    assert "ldd /usr/sbin/nginx" in text
    assert '"not found"' in text
