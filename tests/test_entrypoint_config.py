# -*- coding: utf-8 -*-
"""验收 2/4 的核心：容器启动脚本按白名单把环境变量转成 config.js / CSP / nginx 片段。

这些用例把 docker/entrypoint.sh 真的跑在 shell 里（Git Bash / bash），
校验的是「同一镜像换环境只改环境变量」这件事，而不是文本长得像。
"""

from __future__ import annotations

import pytest

from conftest import config_pairs, run_entrypoint


def test_defaults_when_no_env(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path)
    assert run.rc == 0, run.stderr
    assert config_pairs(run.config_text) == {
        "apiBase": '"/api"',
        "basePath": '"/"',
        "idleTimeoutMinutes": "30",
        "telemetryEnabled": "false",
    }


def test_custom_env_written(bash, tmp_path):
    run = run_entrypoint(
        bash,
        tmp_path,
        {
            "APP_API_BASE": "https://api.example.com/v1",
            "APP_BASE_PATH": "/workbench/",
            "APP_IDLE_TIMEOUT_MINUTES": "45",
            "APP_TELEMETRY_ENABLED": "true",
        },
    )
    assert run.rc == 0, run.stderr
    pairs = config_pairs(run.config_text)
    assert pairs["apiBase"] == '"https://api.example.com/v1"'
    assert pairs["basePath"] == '"/workbench/"'
    assert pairs["idleTimeoutMinutes"] == "45"
    assert pairs["telemetryEnabled"] == "true"


def test_config_js_only_has_whitelisted_keys(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path, {"APP_API_BASE": "/internal-api"})
    keys = set(config_pairs(run.config_text))
    assert keys == {"apiBase", "basePath", "idleTimeoutMinutes", "telemetryEnabled"}


def test_non_whitelisted_env_never_reaches_config_js(bash, tmp_path):
    run = run_entrypoint(
        bash,
        tmp_path,
        {
            "APP_SECRET_TOKEN": "leak-me-not-in-config-js",
            "APP_DEBUG": "1",
            "DATABASE_URL": "postgres://user:pass@db:5432/app",
        },
    )
    assert run.rc == 0, run.stderr
    text = run.config_text
    assert "leak-me-not-in-config-js" not in text
    assert "postgres://" not in text
    assert "APP_SECRET_TOKEN" not in text
    assert "APP_DEBUG" not in text
    # 未命中白名单时给出告警，方便运维自查
    assert "APP_SECRET_TOKEN" in run.stderr
    assert "忽略" in run.stderr


def test_absolute_api_base_opens_csp_connect_src(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path, {"APP_API_BASE": "https://api.example.com/v1"})
    csp = run.csp
    assert "connect-src 'self' https://api.example.com" in csp
    assert "default-src 'self'" in csp
    assert "frame-ancestors 'none'" in csp


def test_relative_api_base_keeps_connect_src_self(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path, {"APP_API_BASE": "/api"})
    csp = run.csp
    assert "connect-src 'self';" in csp
    assert "https://" not in csp


def test_security_headers_always_present_in_snippet(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path)
    snippet = run.snippet("security-headers.conf")
    assert 'X-Content-Type-Options "nosniff" always' in snippet
    assert 'X-Frame-Options "DENY" always' in snippet
    assert 'Referrer-Policy "strict-origin-when-cross-origin" always' in snippet
    assert "always;" in snippet


def test_api_upstream_generates_proxy(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path, {"API_UPSTREAM": "http://api-echo:8080"})
    upstream = run.snippet("api-upstream.conf")
    assert "proxy_pass http://api-echo:8080/;" in upstream
    assert "location /api/" in upstream
    assert "proxy_read_timeout" in upstream
    assert "X-Forwarded-Proto" in upstream


def test_without_upstream_api_is_explicit_404(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path)
    upstream = run.snippet("api-upstream.conf")
    assert "return 404;" in upstream
    assert "proxy_pass" not in upstream


@pytest.mark.parametrize("value", ["http://api:80/", "ftp://api:80", "api:80", "http://api:80/x y"])
def test_invalid_upstream_rejected(bash, tmp_path, value):
    run = run_entrypoint(bash, tmp_path, {"API_UPSTREAM": value})
    assert run.rc != 0
    assert "API_UPSTREAM" in run.stderr


@pytest.mark.parametrize("value", ["0", "1441", "abc", "30.5", "", "-5", "99999"])
def test_invalid_idle_rejected(bash, tmp_path, value):
    run = run_entrypoint(bash, tmp_path, {"APP_IDLE_TIMEOUT_MINUTES": value})
    if value == "":
        # 空值等价于未设置，回落到默认 30
        assert run.rc == 0
        assert config_pairs(run.config_text)["idleTimeoutMinutes"] == "30"
    else:
        assert run.rc != 0
        assert "APP_IDLE_TIMEOUT_MINUTES" in run.stderr


@pytest.mark.parametrize(
    "value", ["workbench", "/a/../b", "/x\"y", "/x\ny", "/x;rm -rf /"]
)
def test_invalid_base_path_rejected(bash, tmp_path, value):
    run = run_entrypoint(bash, tmp_path, {"APP_BASE_PATH": value})
    assert run.rc != 0
    assert "APP_BASE_PATH" in run.stderr


@pytest.mark.parametrize(
    "value",
    [
        "javascript:alert(1)",
        "//evil.example.com",
        "https://api.example.com/\"; alert(1)",
        "api.example.com",
        "/api?x=1",
    ],
)
def test_invalid_api_base_rejected(bash, tmp_path, value):
    run = run_entrypoint(bash, tmp_path, {"APP_API_BASE": value})
    assert run.rc != 0
    assert "APP_API_BASE" in run.stderr


def test_failed_validation_does_not_write_partial_config(bash, tmp_path):
    html = tmp_path / "html"
    html.mkdir()
    sentinel = "/* 上一次的配置 */\nwindow.__APP_CONFIG__ = {};\n"
    (html / "config.js").write_text(sentinel, encoding="utf-8", newline="\n")
    run = run_entrypoint(bash, tmp_path, {"APP_IDLE_TIMEOUT_MINUTES": "9999"}, index_html=None)
    assert run.rc != 0
    assert run.config_text == sentinel


@pytest.mark.parametrize(
    ("raw", "expected"),
    [("yes", "true"), ("1", "true"), ("on", "true"), ("TRUE", "true"),
     ("no", "false"), ("0", "false"), ("off", "false"), ("false", "false")],
)
def test_telemetry_normalization(bash, tmp_path, raw, expected):
    run = run_entrypoint(bash, tmp_path, {"APP_TELEMETRY_ENABLED": raw})
    assert run.rc == 0, run.stderr
    assert config_pairs(run.config_text)["telemetryEnabled"] == expected


def test_invalid_telemetry_rejected(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path, {"APP_TELEMETRY_ENABLED": "maybe"})
    assert run.rc != 0
    assert "APP_TELEMETRY_ENABLED" in run.stderr


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("/workbench", '"/workbench/"'),
        ("/workbench/", '"/workbench/"'),
        ("//a//b/", '"/a/b/"'),
        ("/", '"/"'),
        ("/a/./b", '"/a/b/"'),
    ],
)
def test_base_path_normalization(bash, tmp_path, raw, expected):
    run = run_entrypoint(bash, tmp_path, {"APP_BASE_PATH": raw})
    assert run.rc == 0, run.stderr
    assert config_pairs(run.config_text)["basePath"] == expected


def test_prefix_rewrite_snippet_matches_base_path(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path, {"APP_BASE_PATH": "/workbench/"})
    prefix = run.snippet("prefix-rewrite.conf")
    assert "rewrite ^/workbench/(.*)$ /$1 last;" in prefix


def test_root_base_path_has_no_rewrite(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path, {"APP_BASE_PATH": "/"})
    prefix = run.snippet("prefix-rewrite.conf")
    assert "rewrite" not in prefix


def test_prefix_rewrite_escapes_regex_metacharacters(bash, tmp_path):
    """前缀里的 . 是正则元字符，必须转义，否则 /v1x2/ 也会被错剥。"""
    run = run_entrypoint(bash, tmp_path, {"APP_BASE_PATH": "/v1.2/"})
    prefix = run.snippet("prefix-rewrite.conf")
    assert r"rewrite ^/v1[.]2/(.*)$ /$1 last;" in prefix


def test_base_href_injected_for_prefix(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path, {"APP_BASE_PATH": "/workbench/"})
    assert run.index_text.count('<base href="/workbench/" data-app-base="1">') == 1
    # 注入点必须在 head 内、应用脚本之前
    assert run.index_text.index("<base href=") < run.index_text.index("./assets/index-abc123.js")


def test_base_href_idempotent(bash, tmp_path):
    env = {"APP_BASE_PATH": "/workbench/"}
    run_entrypoint(bash, tmp_path, env)
    first = (tmp_path / "html" / "index.html").read_text(encoding="utf-8")
    # 第二次启动不再重新注入：index_html=None 表示沿用上一轮的 index.html
    second = run_entrypoint(bash, tmp_path, env, index_html=None)
    assert second.rc == 0, second.stderr
    after = second.index_text
    assert after.count("data-app-base") == 1
    assert after == first


def test_root_base_path_has_no_base_tag(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path, {"APP_BASE_PATH": "/"})
    assert "data-app-base" not in run.index_text


def test_config_js_is_a_frozen_global(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path)
    assert "window.__APP_CONFIG__ = Object.freeze({" in run.config_text


def test_startup_log_reports_effective_config(bash, tmp_path):
    run = run_entrypoint(
        bash,
        tmp_path,
        {"APP_API_BASE": "https://api.example.com/v1", "APP_IDLE_TIMEOUT_MINUTES": "15"},
    )
    assert "apiBase=https://api.example.com/v1" in run.stdout
    assert "idle=15m" in run.stdout
    assert "connect-src" in run.stdout


def test_upstream_not_exposed_to_browser(bash, tmp_path):
    run = run_entrypoint(bash, tmp_path, {"API_UPSTREAM": "http://api-internal:8080"})
    assert "api-internal" not in run.config_text
    assert "api-internal" in run.snippet("api-upstream.conf")
