#!/bin/sh
# 镜像体积闸门：docker image inspect 拿真实字节数，超过上限以非零退出。
# 用法：sh scripts/check-image-size.sh <image:tag> [上限MB，默认 60]
set -eu

IMAGE="${1:?用法: sh scripts/check-image-size.sh <image:tag> [上限MB]}"
LIMIT_MB="${2:-60}"

BYTES="$(docker image inspect "$IMAGE" --format '{{.Size}}')"
case "$BYTES" in
  ''|*[!0-9]*) echo "无法读取镜像体积：$IMAGE" >&2; exit 2 ;;
esac

awk -v b="$BYTES" -v l="$LIMIT_MB" -v img="$IMAGE" 'BEGIN {
  mb = b / 1000000;
  printf "%s 体积：%.2f MB（%d 字节）\n", img, mb, b;
  printf "上限：%s MB\n", l;
  if (mb > l) {
    printf "✗ 镜像超过体积预算\n";
    exit 1;
  }
  printf "✓ 镜像在体积预算内\n";
}'
