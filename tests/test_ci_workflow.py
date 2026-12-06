# -*- coding: utf-8 -*-
"""CI 流水线结构断言：阶段齐全、顺序正确、闸门不允许 continue-on-error。"""

from __future__ import annotations

import re

from conftest import WORKFLOW

TEXT = WORKFLOW.read_text(encoding="utf-8")

REQUIRED_STEPS = [
    "安装依赖",
    "lint",
    "typecheck",
    "单元测试",
    "构建（注入版本号与构建时间）",
    "体积检查（首屏 JS gzip ≤ 350 KB）",
    "体积闸门负向演示（超预算必须以非零状态退出）",
    "部署验收测试（pytest）",
    "端到端测试（构建产物 / SPA 回退 / config.js 引导）",
    "镜像构建",
    "镜像体积（docker images）",
    "容器端到端验收（config.js / 响应头 / 白名单 / 反代）",
    "精简变体（严格按 docker images 口径 < 60 MB）",
]


def test_workflow_triggers():
    assert "workflow_dispatch:" in TEXT
    assert "push:" in TEXT
    assert "pull_request:" in TEXT


def test_runs_on_ubuntu_latest():
    assert "runs-on: ubuntu-latest" in TEXT


def test_node_version_is_20():
    assert "NODE_VERSION: '20'" in TEXT
    assert "node-version: ${{ env.NODE_VERSION }}" in TEXT


def test_steps_exist_in_required_order():
    positions = []
    for name in REQUIRED_STEPS:
        idx = TEXT.find(f"name: {name}")
        assert idx != -1, f"缺少步骤：{name}"
        positions.append(idx)
    assert positions == sorted(positions), "CI 步骤顺序与约定的流水线顺序不一致"


def test_install_uses_lockfile():
    assert "npm ci" in TEXT


def test_bundle_gate_enforces_350kb():
    assert "check-bundle-size.mjs --dist dist --budget-kb 350" in TEXT


def test_negative_demo_asserts_nonzero_exit():
    assert 'test "$code" -eq 1' in TEXT
    assert "exit code = $code" in TEXT


def test_image_size_gate_uses_60mb():
    assert "check-image-size.sh" in TEXT
    assert "60" in TEXT


def test_docker_build_passes_build_info_args():
    assert "--build-arg APP_VERSION" in TEXT
    assert "--build-arg BUILD_TIME" in TEXT
    assert "--build-arg APP_COMMIT" in TEXT


def test_no_continue_on_error_on_gates():
    assert "continue-on-error: true" not in TEXT


def test_pipes_do_not_mask_failures():
    """所有带管道的关键步骤都要 set -o pipefail，否则 pytest/docker 失败会被 tee 吞掉。"""
    for step in ("部署验收测试", "容器端到端验收", "体积检查", "镜像构建"):
        block_start = TEXT.find(f"name: {step}")
        assert block_start != -1
        block = TEXT[block_start : block_start + 800]
        assert "set -euo pipefail" in block, f"{step} 步骤缺少 set -euo pipefail"


def test_artifacts_saved_even_on_failure():
    assert "actions/upload-artifact@v4" in TEXT
    assert "if: always()" in TEXT
    assert "path: |" in TEXT


def test_concurrency_and_timeout_declared():
    assert "timeout-minutes:" in TEXT
    assert "cancel-in-progress: true" in TEXT


def test_no_proprietary_ci_syntax():
    """通用 YAML：不出现某家商业 CI 的专有语法（只允许 GitHub Actions 的 jobs/steps）。"""
    for proprietary in ("circleci", "gitlab-ci", "jenkins", "azure-pipelines"):
        assert proprietary not in TEXT.lower()


def test_job_name_is_descriptive():
    assert re.search(r"^jobs:\s*$", TEXT, re.MULTILINE)
    assert "build-test-ship:" in TEXT
