# -*- coding: utf-8 -*-
"""nginx 配置的验收断言（验收 3 的静态侧）：SPA 回退、缓存分层、gzip、安全头、非 root。"""

from __future__ import annotations

from conftest import NGINX_CONF, location_blocks

CONF = NGINX_CONF.read_text(encoding="utf-8")


def test_listens_on_unprivileged_port():
    assert "listen 8080;" in CONF
    assert "listen 80;" not in CONF


def test_no_user_directive_for_non_root():
    assert "user " not in CONF.split("http {", 1)[0]
    assert "\nuser " not in CONF


def test_pid_and_temp_paths_writable_for_non_root():
    assert "pid /var/run/nginx.pid;" in CONF
    for directive in ("client_body_temp_path", "proxy_temp_path", "fastcgi_temp_path"):
        assert f"{directive} /var/cache/nginx/" in CONF


def test_spa_fallback_to_index_html():
    assert "try_files $uri $uri/ /index.html;" in CONF


def test_hashed_assets_cached_one_year_immutable():
    blocks = dict(location_blocks(CONF))
    assets = next(body for head, body in blocks.items() if "assets" in head)
    assert "public, max-age=31536000, immutable" in assets


def test_config_js_never_cached():
    blocks = dict(location_blocks(CONF))
    config_js = next(body for head, body in blocks.items() if "/config.js" in head)
    assert "no-store" in config_js
    assert "must-revalidate" in config_js


def test_index_html_never_cached():
    blocks = dict(location_blocks(CONF))
    index = next(body for head, body in blocks.items() if "/index.html" in head)
    assert "no-cache" in index


def test_gzip_enabled_with_js_payloads():
    assert "gzip on;" in CONF
    assert "application/javascript" in CONF
    assert "gzip_min_length" in CONF
    assert "gzip_vary on;" in CONF


def test_every_location_with_add_header_includes_security_snippet():
    """nginx 的 add_header 不继承：任何自己写 add_header 的 location 都必须 include 安全头片段。"""
    offenders = []
    for head, body in location_blocks(CONF):
        if "add_header" in body:
            if "security-headers.conf" not in body and "api-upstream.conf" not in body:
                offenders.append(head)
    assert offenders == [], f"这些 location 写了 add_header 却没 include 安全头：{offenders}"


def test_runtime_snippets_are_included():
    assert "include /etc/nginx/snippets/security-headers.conf;" in CONF
    assert "include /etc/nginx/snippets/api-upstream.conf;" in CONF
    assert "include /etc/nginx/snippets/prefix-rewrite.conf;" in CONF


def test_csp_is_not_hardcoded_in_static_conf():
    """CSP 必须按环境生成（connect-src 随 APP_API_BASE 变化），不能写死在静态配置里。"""
    assert "Content-Security-Policy" not in CONF


def test_logs_go_to_container_streams():
    assert "access_log /dev/stdout" in CONF
    assert "error_log /dev/stderr" in CONF


def test_server_tokens_disabled():
    assert "server_tokens off;" in CONF


def test_healthcheck_endpoint_does_not_touch_disk():
    blocks = dict(location_blocks(CONF))
    health = next(body for head, body in blocks.items() if "/healthz" in head)
    assert 'return 200 "ok\\n";' in health
    assert "access_log off;" in health
