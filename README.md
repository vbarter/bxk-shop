# AI 订阅与数字服务自动代充商城 (`bxk-shop`)

面向 ChatGPT Plus / Pro、Claude Pro / Max、Google Gemini、SuperGrok 等数字订阅服务的在线代充与自助发卡平台。支持多规格商品展示、游客免注册邮箱查单、多链 USDT / 支付宝扫码收款、本地备货卡密池自动发卡、代理与独立分店系统以及管理后台数据分析。

---

## 快速启动

要求 Node.js `>= 22.16.0`（使用内置 `node:sqlite`）。

```bash
npm install
npm run dev
```

- 订阅商城首页：`http://127.0.0.1:5190/`
- 订单查询中心：`http://127.0.0.1:5190/orders`
- 充值教程与说明：`http://127.0.0.1:5190/help`
- 代理与分店中心：`http://127.0.0.1:5190/agent`
- 管理后台工作台：`http://127.0.0.1:5190/admin`

---

## 构建与测试

```bash
npm test
npm run build
npm start
```

---

## 生产部署要点

详细步骤见 [deploy/production/README.md](deploy/production/README.md)。

1. **安全基线**：
   - 生产环境须配置 `NODE_ENV=production`、`TURNSTILE_MODE=live`、独立的 32 字节 `APP_BUYER_INFO_KEY_B64` 与 `APP_MFA_KEY_B64`，并关闭 `APP_DEMO_ACCOUNTS` 与 `APP_SIMULATED_PAYMENTS`。
2. **管理员初始化与备份**：
   - 创建生产管理员：`echo "你的强密码" | npm run admin:create -- admin@bxkaishop.com Admin`
   - 在线一致性加密备份：`npm run backup`
