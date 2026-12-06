#!/bin/sh
# 容器启动脚本：把白名单内的环境变量转成运行时配置（config.js）与 nginx 片段。
#
# 设计要点：
#   1. 只读取白名单变量，其余 APP_* 变量一律忽略并打一行告警（避免密钥/内部地址被写进前端）。
#   2. 所有值先校验再转义；校验失败直接退出（fail fast），不会带着半截配置启动。
#   3. 同一镜像换环境只改环境变量：config.js 与 CSP 的 connect-src 都随之变化。
#   4. API_UPSTREAM 只写进 nginx 片段，不写进 config.js —— 内网地址不该出现在浏览器可见文件里。
set -eu

HTML_DIR="${HTML_DIR:-/usr/share/nginx/html}"
SNIPPET_DIR="${SNIPPET_DIR:-/etc/nginx/snippets}"
CONFIG_FILE="${CONFIG_FILE:-$HTML_DIR/config.js}"
SECURITY_FILE="${SECURITY_FILE:-$SNIPPET_DIR/security-headers.conf}"
UPSTREAM_FILE="${UPSTREAM_FILE:-$SNIPPET_DIR/api-upstream.conf}"
PREFIX_FILE="${PREFIX_FILE:-$SNIPPET_DIR/prefix-rewrite.conf}"

ALLOWED="APP_API_BASE APP_BASE_PATH APP_IDLE_TIMEOUT_MINUTES APP_TELEMETRY_ENABLED API_UPSTREAM"

log() { printf 'entrypoint: %s\n' "$*"; }
die() { printf 'entrypoint: 错误：%s\n' "$*" >&2; exit 1; }

# ---- 取值（白名单） ---------------------------------------------------------
API_BASE="${APP_API_BASE:-/api}"
BASE_PATH="${APP_BASE_PATH:-/}"
IDLE_MINUTES="${APP_IDLE_TIMEOUT_MINUTES:-30}"
TELEMETRY_RAW="${APP_TELEMETRY_ENABLED:-false}"
API_UPSTREAM_RAW="${API_UPSTREAM:-}"

# 未命中白名单的 APP_* 变量：只告警，不写入任何产物
for name in $(env | sed -n 's/^\(APP_[A-Za-z0-9_]*\)=.*/\1/p'); do
  case " $ALLOWED " in
    *" $name "*) ;;
    *) printf 'entrypoint: 忽略白名单之外的环境变量 %s（不会写入 config.js）\n' "$name" >&2 ;;
  esac
done

# ---- 校验 -------------------------------------------------------------------
has_cntrl() {
  case "$1" in
    *[[:cntrl:]]*) return 0 ;;
  esac
  return 1
}

validate_api_base() {
  v="$1"
  [ -n "$v" ] || die "APP_API_BASE 不能为空"
  has_cntrl "$v" && die "APP_API_BASE 含控制字符"
  case "$v" in
    http://*|https://*)
      printf '%s' "$v" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~%/-]*)?$' \
        || die "APP_API_BASE 不是合法的绝对地址：$v"
      ;;
    /*)
      printf '%s' "$v" | grep -Eq '^/[A-Za-z0-9._~%/-]*$' \
        || die "APP_API_BASE 站内前缀只允许字母数字与 ._~%/-：$v"
      case "$v" in
        //*) die "APP_API_BASE 不接受协议相对地址：$v" ;;
      esac
      ;;
    *) die "APP_API_BASE 必须以 / 或 http(s):// 开头：$v" ;;
  esac
}

validate_base_path() {
  v="$1"
  [ -n "$v" ] || die "APP_BASE_PATH 不能为空"
  has_cntrl "$v" && die "APP_BASE_PATH 含控制字符"
  case "$v" in
    /*) ;;
    *) die "APP_BASE_PATH 必须以 / 开头：$v" ;;
  esac
  printf '%s' "$v" | grep -Eq '^/[A-Za-z0-9._/-]*$' \
    || die "APP_BASE_PATH 只允许字母数字与 ._/-：$v"
  case "/$v/" in
    */../*) die "APP_BASE_PATH 不允许包含 ..：$v" ;;
  esac
}

validate_idle() {
  v="$1"
  case "$v" in
    ''|*[!0-9]*) die "APP_IDLE_TIMEOUT_MINUTES 必须是整数：$v" ;;
  esac
  if [ "${#v}" -gt 4 ]; then
    die "APP_IDLE_TIMEOUT_MINUTES 超出范围：$v"
  fi
  if [ "$v" -lt 1 ] || [ "$v" -gt 1440 ]; then
    die "APP_IDLE_TIMEOUT_MINUTES 必须在 1..1440 之间：$v"
  fi
}

normalize_bool() {
  case "$1" in
    1|true|TRUE|True|yes|YES|on|ON) printf 'true' ;;
    0|false|FALSE|False|no|NO|off|OFF|'') printf 'false' ;;
    *) die "APP_TELEMETRY_ENABLED 只接受 true/false/1/0/yes/no/on/off：$1" ;;
  esac
}

validate_upstream() {
  [ -z "$1" ] && return 0
  has_cntrl "$1" && die "API_UPSTREAM 含控制字符"
  printf '%s' "$1" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~%/-]*)?$' \
    || die "API_UPSTREAM 必须是 http(s)://host[:port][/path]：$1"
  case "$1" in
    */) die "API_UPSTREAM 结尾不要带 /：$1" ;;
  esac
}

validate_api_base "$API_BASE"
validate_base_path "$BASE_PATH"
validate_idle "$IDLE_MINUTES"
TELEMETRY="$(normalize_bool "$TELEMETRY_RAW")"
validate_upstream "$API_UPSTREAM_RAW"

# 归一化 base path：补齐首尾斜杠、去掉空段
BASE_PATH="$(printf '%s' "$BASE_PATH" | sed -e 's#//*#/#g' -e 's#/$##')"
[ -n "$BASE_PATH" ] || BASE_PATH="/"
[ "$BASE_PATH" = "/" ] || BASE_PATH="$BASE_PATH/"
# 去掉 . 段（/a/./b → /a/b）
BASE_PATH="$(printf '%s' "$BASE_PATH" | sed -e 's#/\./#/#g' -e 's#/\.$#/#')"
[ -n "$BASE_PATH" ] || BASE_PATH="/"

# ---- 转义（JS 字符串字面量） -------------------------------------------------
# 用 awk 而不是 sed：busybox 与 GNU 的 sed 在 \u 转义上行为不一致，awk 逐字符处理可控。
escape_js() {
  JS_RAW="$1" awk 'BEGIN {
    s = ENVIRON["JS_RAW"]; out = "";
    bs = sprintf("%c", 92); dq = sprintf("%c", 34); sq = sprintf("%c", 39);
    for (i = 1; i <= length(s); i++) {
      c = substr(s, i, 1);
      if (c == bs) out = out bs bs;
      else if (c == dq) out = out bs dq;
      else if (c == sq) out = out bs "u0027";
      else if (c == "<") out = out bs "u003C";
      else if (c == ">") out = out bs "u003E";
      else if (c == "&") out = out bs "u0026";
      else out = out c;
    }
    printf "%s", out;
  }'
}

# ---- 生成 config.js ---------------------------------------------------------
API_BASE_JS="$(escape_js "$API_BASE")"
BASE_PATH_JS="$(escape_js "$BASE_PATH")"
GENERATED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

tmp_config="$CONFIG_FILE.tmp"
umask 022
cat > "$tmp_config" <<EOF
/* 由 /usr/local/bin/entrypoint.sh 在容器启动时生成，请勿手工修改。
 * 只包含白名单内的运行时配置；白名单：APP_API_BASE / APP_BASE_PATH /
 * APP_IDLE_TIMEOUT_MINUTES / APP_TELEMETRY_ENABLED。
 * 生成时间：$GENERATED_AT
 */
window.__APP_CONFIG__ = Object.freeze({
  apiBase: "$API_BASE_JS",
  basePath: "$BASE_PATH_JS",
  idleTimeoutMinutes: $IDLE_MINUTES,
  telemetryEnabled: $TELEMETRY
});
EOF
mv "$tmp_config" "$CONFIG_FILE"

# ---- 生成 CSP / 安全响应头 ---------------------------------------------------
# connect-src：默认只允许 self；APP_API_BASE 是绝对地址时再放行它的源。
CONNECT_SRC="'self'"
case "$API_BASE" in
  http://*|https://*)
    ORIGIN="$(printf '%s' "$API_BASE" | sed -e 's#^\(https\{0,1\}://[^/]*\).*#\1#')"
    CONNECT_SRC="'self' $ORIGIN"
    ;;
esac

mkdir -p "$SNIPPET_DIR"
tmp_security="$SECURITY_FILE.tmp"
cat > "$tmp_security" <<EOF
# 由 entrypoint.sh 生成，请勿手工修改。
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src $CONNECT_SRC; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header X-Frame-Options "DENY" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
EOF
mv "$tmp_security" "$SECURITY_FILE"

# ---- 生成 /api 反向代理片段（可选） ------------------------------------------
tmp_upstream="$UPSTREAM_FILE.tmp"
if [ -n "$API_UPSTREAM_RAW" ]; then
  cat > "$tmp_upstream" <<EOF
# 由 entrypoint.sh 生成：把 /api/ 反代到 API_UPSTREAM=$API_UPSTREAM_RAW
location /api/ {
    include $SECURITY_FILE;
    proxy_http_version 1.1;
    proxy_set_header Host \$host;
    proxy_set_header X-Real-IP \$remote_addr;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
    proxy_connect_timeout 5s;
    proxy_send_timeout 30s;
    proxy_read_timeout 30s;
    proxy_pass $API_UPSTREAM_RAW/;
}
EOF
else
  cat > "$tmp_upstream" <<EOF
# 未设置 API_UPSTREAM：/api/ 明确返回 404，
# 避免 SPA 回退把 index.html 当成 API 响应返回（前端报解析错误更难排查）。
location /api/ {
    include $SECURITY_FILE;
    return 404;
}
EOF
fi
mv "$tmp_upstream" "$UPSTREAM_FILE"

# ---- 挂载前缀 ---------------------------------------------------------------
# 1) nginx：server 级 rewrite 把 "<前缀>/..." 剥成 "/..."，之后的 location 与缓存规则
#    完全复用根路径那一套，不需要 alias + try_files 这种容易出错的组合。
# 2) 入口页：注入 <base href="<前缀>">，让 ./assets/ 这类相对引用在任意深度的前端路由下都对。
#    产物本身仍按相对路径构建，所以同一份 dist 既能部署在根，也能部署在前缀下。
tmp_prefix="$PREFIX_FILE.tmp"
if [ "$BASE_PATH" = "/" ]; then
  cat > "$tmp_prefix" <<'EOF'
# APP_BASE_PATH=/ ：不需要前缀重写
EOF
else
  prefix_path="${BASE_PATH%/}"
  # 前缀里的 . 是 nginx 正则元字符：换成字符类 [.]，不依赖 sed/awk 的转义方言
  escaped_prefix="$(printf '%s' "$prefix_path" | sed 's/\./[.]/g')"
  cat > "$tmp_prefix" <<EOF
# 由 entrypoint.sh 生成：把挂载前缀剥掉再做 location 匹配
rewrite ^$escaped_prefix/(.*)\$ /\$1 last;
rewrite ^$escaped_prefix\$ / last;
EOF
fi
mv "$tmp_prefix" "$PREFIX_FILE"

if [ -f "$HTML_DIR/index.html" ]; then
  tmp_index="$HTML_DIR/index.html.tmp"
  BASE_PATH_FOR_AWK="$BASE_PATH" awk '
    BEGIN { base = ENVIRON["BASE_PATH_FOR_AWK"]; injected = 0 }
    /data-app-base="1"/ { next }
    {
      line = $0
      # 构建产物用绝对 /config.js（避免被 Vite 当成可打包入口）；
      # 有挂载前缀时改成 "<前缀>/config.js"，由 nginx 的 prefix rewrite 剥回 /config.js
      if (base != "/") gsub(/src="\/config.js"/, "src=\"" base "config.js\"", line)
      print line
      if (!injected && line ~ /<head>/) {
        if (base != "/") printf "    <base href=\"%s\" data-app-base=\"1\">\n", base
        injected = 1
      }
    }
  ' "$HTML_DIR/index.html" > "$tmp_index"
  mv "$tmp_index" "$HTML_DIR/index.html"
fi

log "config.js 已生成：apiBase=$API_BASE basePath=$BASE_PATH idle=${IDLE_MINUTES}m telemetry=$TELEMETRY"
log "CSP connect-src: $CONNECT_SRC"
if [ -n "$API_UPSTREAM_RAW" ]; then
  log "已启用 /api 反代：$API_UPSTREAM_RAW"
fi

# 非 root 运行：把 CMD 交给 exec，保证信号（SIGQUIT 优雅退出）直达 nginx
exec "$@"
