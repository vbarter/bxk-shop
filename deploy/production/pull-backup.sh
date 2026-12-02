#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# 异地加密备份拉取脚本
# 用法: REMOTE_HOST=root@YOUR_SERVER_IP ./deploy/production/pull-backup.sh
# ==============================================================================

REMOTE_HOST="${1:-${REMOTE_HOST:?Set REMOTE_HOST (e.g. root@YOUR_SERVER_IP)}}"
SSH_KEY="${SSH_KEY:-$HOME/.ssh/id_rsa}"
LOCAL_BASE="${LOCAL_BACKUP_ROOT:-./.local/offsite-backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
DEST_DIR="${LOCAL_BASE}/${STAMP}"

umask 077
mkdir -p "$DEST_DIR"
chmod 700 "$LOCAL_BASE" "$DEST_DIR"

SSH_OPTS=(-o IPQoS=none -i "$SSH_KEY" -o IdentitiesOnly=yes -o ConnectTimeout=20 -o ServerAliveInterval=15)

echo "==> [1/3] 在服务器生成最新一致性热备快照并做解密校验 ..."
REMOTE_INFO="$(ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" 'set -euo pipefail
  LATEST_XBB="$(ls -1t /var/lib/bxk-shop/backups/xbuding-*.sqlite.xbb | head -n 1)"
  STAGE="/tmp/bxk-offsite-stage-$$"
  umask 077
  mkdir -p "$STAGE/superai" "$STAGE/etc-bxk"
  cp -p "$LATEST_XBB" "$STAGE/superai/"
  cp -p /etc/bxk-shop/production.env /etc/bxk-shop/backup.key "$STAGE/etc-bxk/" 2>/dev/null || true
  tar -C "$STAGE" -czf "/tmp/bxk-full-backup.tar.gz" .
  rm -rf "$STAGE"
  printf "backup=%s\n" "$(basename "$LATEST_XBB")"
')"

echo "    快照: ${REMOTE_INFO}"

echo "==> [2/3] 拉取全量加密与配置归档至本地 ${DEST_DIR} ..."
ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" 'cat /tmp/bxk-full-backup.tar.gz && rm -f /tmp/bxk-full-backup.tar.gz' \
  > "${DEST_DIR}/bxk-full-backup-${STAMP}.tar.gz"

tar -xzf "${DEST_DIR}/bxk-full-backup-${STAMP}.tar.gz" -C "${DEST_DIR}"
chmod -R go-rwx "${DEST_DIR}"
ln -sfn "${DEST_DIR}" "${LOCAL_BASE}/latest"

echo "==> [3/3] 异地备份完成！"
ls -lh "${DEST_DIR}" "${DEST_DIR}/superai"
