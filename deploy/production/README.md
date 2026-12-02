# 生产部署与上线手册 (`bxk-shop`)

支持 **systemd + Nginx（推荐轻量 VPS）** 或 **Docker Compose + Caddy** 部署。
整个流程按阶段推进，每个阶段均有明确验收标准。

```
阶段 0 准备      →  阶段 1 构建启动+MFA  →  阶段 2 商品定价与备份  →  阶段 3 开启收款  →  正式开放
(域名/密钥/目录)      (展示预览模式)          (自检通过)              (小额实单验收)
```

> [!TIP]
> **先上线展示版（暂不开放支付）**：保持 `USDT_MODE=disabled`、`ALIPAY_MODE=disabled`，系统自动进入「仅浏览」模式：
> 商品、价格、教程、条款、代理申请都正常展示，顶部显示公告，下单入口关闭（服务端亦拒绝下单请求）。公告文字可通过 `APP_ORDERING_NOTICE` 自定义。

---

## 阶段 0：准备（仅首次）

```bash
# 确保系统时间同步
timedatectl set-ntp true && timedatectl status | grep synchronized

install -d -m 0700 /etc/bxk-shop /etc/bxk-shop/ssl /var/lib/bxk-shop /var/lib/bxk-shop/backups

# 独立备份密钥（离线保存一份，丢失则备份无法解密）
openssl rand -base64 32 > /etc/bxk-shop/backup.key
chmod 0400 /etc/bxk-shop/backup.key

# 生成两把应用密钥，分别填入 /etc/bxk-shop/production.env
openssl rand -base64 32   # → APP_BUYER_INFO_KEY_B64
openssl rand -base64 32   # → APP_MFA_KEY_B64
```

在 Cloudflare 后台为 `www.bxkaishop.com`、`bxkaishop.com` 创建 **Turnstile** 站点（Managed 模式），拿到站点公钥/私钥；DNS 为 `bxkaishop.com` 与 `www.bxkaishop.com` 添加 A 记录指向服务器公网 IP。

创建 `/etc/bxk-shop/production.env`（`chmod 0600`）：

```dotenv
NODE_ENV=production
APP_ORIGIN=https://www.bxkaishop.com
HOST=127.0.0.1
PORT=5200
APP_TRUSTED_PROXY_IPS=127.0.0.1
DATABASE_PATH=/var/lib/bxk-shop/bxk-shop.sqlite
BACKUP_DIR=/var/lib/bxk-shop/backups
BACKUP_KEY_FILE=/etc/bxk-shop/backup.key

APP_DEMO_ACCOUNTS=false
APP_SIMULATED_PAYMENTS=false
APP_REQUIRE_ADMIN_MFA=true

TURNSTILE_MODE=live
TURNSTILE_SITE_KEY=正式站点公钥
TURNSTILE_SECRET_KEY=正式服务端私钥
TURNSTILE_HOSTNAMES=www.bxkaishop.com,bxkaishop.com

APP_BUYER_INFO_KEY_B64=上面生成的第 1 把
APP_MFA_KEY_B64=上面生成的第 2 把

# USDT 链上收款（未配置自控钱包地址前保持 disabled）
USDT_MODE=disabled
USDT_NETWORKS=bep20,trc20
USDT_BEP20_ADDRESS=
USDT_TRC20_ADDRESS=
TRONGRID_API_KEY=
MANUAL_REFUND_RECEIPTS_ENABLED=false

# 站内原生支付宝付款码（未开通渠道前保持 disabled；开通后设为 epay 或 f2f）
ALIPAY_MODE=disabled
EPAY_BASE_URL=https://zpayz.cn
EPAY_PID=
EPAY_KEY=
EPAY_TYPE=alipay

# 自动发货邮件通知（Resend 或 SMTP）
EMAIL_MODE=disabled
EMAIL_FROM="BXK AI Shop <noreply@bxkaishop.com>"
EMAIL_RESEND_API_KEY=

# 运营告警（Telegram，可选）
NOTIFY_TELEGRAM_BOT_TOKEN=
NOTIFY_TELEGRAM_CHAT_ID=
NOTIFY_DAILY_REPORT_HOUR=9
NOTIFY_REPORT_TZ_OFFSET=8
```

### 配置 Telegram 机器人（可选）

1. Telegram 搜索 `@BotFather` → `/newbot` 获取 Token。
2. 私聊机器人发送 `/start` 或把机器人拉入运营群并 `@机器人 hi`。
3. 运行查出 `chat_id` 并测试推送：

```bash
read -rs TG_TOKEN && printf '%s' "$TG_TOKEN" | npm run -s telegram:setup -- --test; unset TG_TOKEN
```

> [!IMPORTANT]
> 若开启 USDT 收款，收款地址必须是**你自己掌握私钥/助记词**的自控钱包，不要使用交易所充值地址。

---

## 阶段 1：构建启动（systemd + Nginx）与管理员 MFA

```bash
cd /root/dev/bxk-shop
npm ci --no-audit --no-fund
npm run build

# 创建初始管理员（密码从标准输入读取，≥12 位）
read -rs ADMIN_PW && printf '%s' "$ADMIN_PW" | node --env-file=/etc/bxk-shop/production.env \
  scripts/create-admin.mjs admin@bxkaishop.com Admin; unset ADMIN_PW

# 安装 systemd 服务与隔离 Nginx 配置
cp deploy/production/bxk-shop.service /etc/systemd/system/bxk-shop.service
systemctl daemon-reload && systemctl enable --now bxk-shop.service

cp deploy/production/bxk-shop.nginx.conf /etc/nginx/conf.d/z-bxk-shop.conf
nginx -t && systemctl reload nginx
```

浏览器打开 `https://www.bxkaishop.com/login` 登录 → 前往「个人中心」→ 用 Authenticator 扫码绑定 MFA → **离线保存 8 个恢复码** → 重新登录进入 `/admin`。

**通过标准**：能进入 `/admin`；`https://www.bxkaishop.com/api/healthz` 返回 `{"ok":true}`。

---

## 阶段 2：定时加密备份与恢复演练

```bash
cat > /etc/cron.d/bxk-shop-backup <<'EOF'
20 4 * * * root /usr/local/bin/bxk-shop-node --env-file=/etc/bxk-shop/production.env /root/dev/bxk-shop/scripts/backup.mjs >> /var/log/bxk-shop-backup.log 2>&1
EOF

# 立即执行一次并做解密恢复校验
node --env-file=/etc/bxk-shop/production.env scripts/backup.mjs
LATEST=$(ls -t /var/lib/bxk-shop/backups/*.xbb | head -1)
node --env-file=/etc/bxk-shop/production.env scripts/verify-backup.mjs "$LATEST"
# 期望输出 {"verified":true,...}
```

> [!WARNING]
> 请定期将 `/var/lib/bxk-shop/backups/*.xbb` 同步到异地存储，并离线保管 `/etc/bxk-shop/backup.key` 与 `APP_BUYER_INFO_KEY_B64`。

---

## 阶段 3：开启真实收款（灰度验证）

完成管理员 MFA 绑定、商品/卡密配置及支付渠道连通检查（如 `npm run zpay:check`、`npm run email:check -- 你的邮箱`）后，修改 `/etc/bxk-shop/production.env` 开启对应支付模式并重启：

```bash
systemctl restart bxk-shop.service
journalctl -u bxk-shop.service -n 50 --no-pager
```

建议用无痕窗口完成一笔最小金额的完整实单测试，确认支付回调、订单状态流转与邮件发货无误后再对外开放。

---

## 日常运维速查

| 场景 | 操作 |
| --- | --- |
| 更新代码发布 | `cd /root/dev/bxk-shop && git pull && npm ci && npm run build && systemctl restart bxk-shop` |
| 查看运行日志 | `journalctl -u bxk-shop -f`；Nginx 日志 `/var/log/nginx/bxk-shop.access.log` |
| 暂停前台下单 | 在 `/etc/bxk-shop/production.env` 设 `APP_ORDERING_PAUSED=true` 并重启服务 |
| 收到错转/少转 USDT | 后台「收款核对」处理未匹配转账，绑定订单或标记线下处理 |
