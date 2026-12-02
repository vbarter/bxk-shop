import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

let savepointSeq = 0

export function openDatabase(filename) {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true })
  const db = new DatabaseSync(filename)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password TEXT,
      role TEXT NOT NULL DEFAULT 'customer',
      agent_status TEXT NOT NULL DEFAULT 'none',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_mfa (
      user_id TEXT PRIMARY KEY REFERENCES users(id),
      secret_cipher TEXT,
      pending_cipher TEXT,
      pending_expires INTEGER,
      enabled INTEGER NOT NULL DEFAULT 0,
      last_counter INTEGER NOT NULL DEFAULT -1,
      recovery_hashes TEXT NOT NULL DEFAULT '[]'
    );

    CREATE TABLE IF NOT EXISTS admall_categories (
      cate_id INTEGER PRIMARY KEY,
      cate_name TEXT NOT NULL,
      pid INTEGER NOT NULL DEFAULT 0,
      level INTEGER NOT NULL DEFAULT 0,
      pic TEXT NOT NULL DEFAULT '',
      sort INTEGER NOT NULL DEFAULT 0,
      is_show INTEGER NOT NULL DEFAULT 1,
      need_buyer_info INTEGER NOT NULL DEFAULT 0,
      buyer_info_config TEXT NOT NULL DEFAULT '[]',
      updated_at INTEGER NOT NULL DEFAULT 0,
      synced_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS products (
      id TEXT PRIMARY KEY,
      upstream_product_id INTEGER UNIQUE,
      data TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admall_sync_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      idempotency_key TEXT NOT NULL,
      request TEXT NOT NULL,
      snapshot TEXT NOT NULL,
      amount INTEGER NOT NULL CHECK(amount >= 0),
      contact TEXT NOT NULL,
      note TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      payment TEXT NOT NULL DEFAULT 'pending',
      fulfillment TEXT NOT NULL DEFAULT 'unstarted',
      assigned_to TEXT REFERENCES users(id),
      delivery_note TEXT,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      UNIQUE(user_id, idempotency_key)
    );
    CREATE INDEX IF NOT EXISTS orders_owner ON orders(user_id, created_at);

    CREATE TABLE IF NOT EXISTS supplier_orders (
      order_id TEXT PRIMARY KEY REFERENCES orders(id),
      out_order_sn TEXT NOT NULL UNIQUE,
      mode TEXT NOT NULL,
      product_id INTEGER NOT NULL,
      sku_key TEXT NOT NULL,
      value_id INTEGER,
      cart_num INTEGER NOT NULL CHECK(cart_num > 0),
      buyer_info_cipher TEXT,
      buyer_info_masked TEXT NOT NULL DEFAULT '[]',
      shipping_cipher TEXT,
      shipping_masked TEXT,
      state TEXT NOT NULL DEFAULT 'pending',
      terminal INTEGER NOT NULL DEFAULT 0,
      group_order_id INTEGER,
      group_order_sn TEXT,
      pay_price TEXT,
      sub_orders_json TEXT NOT NULL DEFAULT '[]',
      delivery_summary TEXT,
      verify_code TEXT,
      upstream_refund_json TEXT NOT NULL DEFAULT '[]',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_poll_at INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS supplier_orders_poll ON supplier_orders(terminal, next_poll_at);

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
      amount INTEGER NOT NULL,
      channel TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id),
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tickets (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      message TEXT NOT NULL,
      reply TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS applications (
      user_id TEXT PRIMARY KEY REFERENCES users(id),
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit (
      id INTEGER PRIMARY KEY,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      target TEXT NOT NULL,
      detail TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS local_cdk_pool (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      sku_key TEXT NOT NULL DEFAULT 'default',
      code TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'available',
      order_id TEXT REFERENCES orders(id),
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      used_at TEXT
    );
    CREATE INDEX IF NOT EXISTS local_cdk_pool_avail ON local_cdk_pool(product_id, status, id);

    CREATE TABLE IF NOT EXISTS guest_orders (
      order_id TEXT PRIMARY KEY REFERENCES orders(id),
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
      contact TEXT NOT NULL,
      query_hash TEXT NOT NULL,
      checkout_key TEXT NOT NULL UNIQUE
    );
    CREATE INDEX IF NOT EXISTS guest_order_email ON guest_orders(contact);

    CREATE TABLE IF NOT EXISTS guest_order_sessions (
      token TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES guest_orders(order_id),
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_challenges (
      id TEXT PRIMARY KEY,
      binding TEXT NOT NULL,
      path TEXT NOT NULL,
      action TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      state TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_tokens (
      token_hash TEXT PRIMARY KEY,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS security_events (
      id INTEGER PRIMARY KEY,
      kind TEXT NOT NULL,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      ip_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shops (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL UNIQUE REFERENCES users(id),
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      logo_url TEXT NOT NULL DEFAULT '',
      theme TEXT NOT NULL DEFAULT 'pine',
      support TEXT NOT NULL DEFAULT '',
      contact_telegram TEXT NOT NULL DEFAULT '',
      contact_qq TEXT NOT NULL DEFAULT '',
      contact_wechat TEXT NOT NULL DEFAULT '',
      contact_x TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','suspended')),
      review_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shop_listings (
      shop_id TEXT NOT NULL REFERENCES shops(id),
      package_id TEXT NOT NULL,
      price INTEGER NOT NULL CHECK(price > 0),
      active INTEGER NOT NULL DEFAULT 1,
      PRIMARY KEY(shop_id, package_id)
    );

    CREATE TABLE IF NOT EXISTS shop_orders (
      order_id TEXT PRIMARY KEY REFERENCES orders(id),
      shop_id TEXT NOT NULL REFERENCES shops(id),
      retail INTEGER NOT NULL,
      supply INTEGER NOT NULL,
      CHECK(retail >= supply AND supply > 0)
    );
    CREATE INDEX IF NOT EXISTS shop_sales ON shop_orders(shop_id, order_id);

    CREATE TABLE IF NOT EXISTS shop_ledger (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      order_id TEXT NOT NULL REFERENCES orders(id),
      kind TEXT NOT NULL CHECK(kind IN ('accrual','settlement','payout')),
      amount INTEGER NOT NULL CHECK(amount >= 0),
      fee INTEGER NOT NULL DEFAULT 0,
      deduction INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL,
      actor TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      UNIQUE(order_id, kind)
    );

    CREATE TABLE IF NOT EXISTS shop_withdrawals (
      id TEXT PRIMARY KEY,
      shop_id TEXT NOT NULL REFERENCES shops(id),
      owner_id TEXT NOT NULL REFERENCES users(id),
      amount INTEGER NOT NULL CHECK(amount > 0),
      fee INTEGER NOT NULL DEFAULT 0 CHECK(fee >= 0),
      net_amount INTEGER NOT NULL CHECK(net_amount > 0),
      method TEXT NOT NULL CHECK(method IN ('usdt','alipay')),
      network TEXT NOT NULL DEFAULT '',
      account TEXT NOT NULL,
      account_name TEXT NOT NULL DEFAULT '',
      rate_bp INTEGER,
      estimated_usdt_micro INTEGER,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','rejected')),
      note TEXT NOT NULL DEFAULT '',
      payout_reference TEXT UNIQUE,
      review_note TEXT NOT NULL DEFAULT '',
      reviewer TEXT REFERENCES users(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_open_shop_withdrawal ON shop_withdrawals(shop_id) WHERE status = 'pending';
    CREATE INDEX IF NOT EXISTS shop_withdrawals_shop ON shop_withdrawals(shop_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS shop_withdrawal_items (
      withdrawal_id TEXT NOT NULL REFERENCES shop_withdrawals(id),
      order_id TEXT NOT NULL REFERENCES orders(id),
      amount INTEGER NOT NULL CHECK(amount > 0),
      PRIMARY KEY(withdrawal_id, order_id)
    );
    CREATE INDEX IF NOT EXISTS shop_withdrawal_items_order ON shop_withdrawal_items(order_id);

    CREATE TABLE IF NOT EXISTS refunds (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      idempotency_key TEXT NOT NULL,
      request TEXT NOT NULL,
      requested_amount INTEGER NOT NULL CHECK(requested_amount > 0),
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','approved','rejected','canceled','succeeded')),
      amount INTEGER,
      review_note TEXT,
      review_json TEXT,
      reviewer TEXT REFERENCES users(id),
      delivery_action TEXT CHECK(delivery_action IN ('stop','continue')),
      agent_deduction INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, idempotency_key)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_open_refund ON refunds(order_id) WHERE status IN ('requested','approved');
    CREATE INDEX IF NOT EXISTS refunds_order ON refunds(order_id, created_at);

    CREATE TABLE IF NOT EXISTS refund_executions (
      refund_id TEXT PRIMARY KEY REFERENCES refunds(id),
      payment_id TEXT NOT NULL REFERENCES payments(id),
      amount INTEGER NOT NULL CHECK(amount > 0),
      channel TEXT NOT NULL CHECK(channel = 'simulator'),
      reference TEXT NOT NULL UNIQUE,
      actor TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS manual_refund_records (
      refund_id TEXT PRIMARY KEY REFERENCES refunds(id),
      payment_id TEXT NOT NULL REFERENCES payments(id),
      network TEXT NOT NULL,
      address TEXT NOT NULL,
      amount_micro INTEGER NOT NULL CHECK(amount_micro > 0),
      note TEXT NOT NULL,
      address_confirmation TEXT NOT NULL,
      tx_hash TEXT,
      proof_reference TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','pending','verified')),
      receipt_json TEXT,
      actor TEXT NOT NULL REFERENCES users(id),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shop_refund_adjustments (
      refund_id TEXT PRIMARY KEY REFERENCES refunds(id),
      shop_id TEXT NOT NULL REFERENCES shops(id),
      order_id TEXT NOT NULL REFERENCES orders(id),
      amount INTEGER NOT NULL CHECK(amount >= 0),
      basis TEXT NOT NULL CHECK(basis IN ('accrual','settlement','payout')),
      note TEXT NOT NULL,
      actor TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shop_refund_recoveries (
      refund_id TEXT PRIMARY KEY REFERENCES shop_refund_adjustments(refund_id),
      reference TEXT NOT NULL UNIQUE,
      actor TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_invoices (
      id TEXT PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id),
      mode TEXT NOT NULL,
      network TEXT NOT NULL,
      address TEXT NOT NULL,
      amount_micro INTEGER NOT NULL CHECK(amount_micro > 0),
      rate_bp INTEGER NOT NULL,
      order_amount INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','paid','superseded','expired')),
      tx_key TEXT,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      paid_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS invoice_open_amount ON payment_invoices(mode, network, amount_micro) WHERE status = 'open';
    CREATE INDEX IF NOT EXISTS invoice_order ON payment_invoices(order_id, created_at);
    CREATE INDEX IF NOT EXISTS invoice_amount ON payment_invoices(mode, network, amount_micro, created_at);

    CREATE TABLE IF NOT EXISTS chain_transfers (
      key TEXT PRIMARY KEY,
      mode TEXT NOT NULL,
      network TEXT NOT NULL,
      tx_hash TEXT NOT NULL,
      from_address TEXT NOT NULL,
      to_address TEXT NOT NULL,
      amount_micro INTEGER NOT NULL,
      exact INTEGER NOT NULL DEFAULT 1,
      observed_at INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('matched','late','duplicate','unmatched','resolved','ignored')),
      invoice_id TEXT REFERENCES payment_invoices(id),
      order_id TEXT REFERENCES orders(id),
      note TEXT,
      resolved_by TEXT,
      resolved_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS chain_transfer_status ON chain_transfers(mode, status, observed_at);

    CREATE TABLE IF NOT EXISTS chain_cursors (
      mode TEXT NOT NULL,
      network TEXT NOT NULL,
      cursor TEXT NOT NULL,
      failures INTEGER NOT NULL DEFAULT 0,
      next_at INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(mode, network)
    );

    CREATE TABLE IF NOT EXISTS operational_alerts (
      key TEXT PRIMARY KEY,
      severity TEXT NOT NULL,
      code TEXT NOT NULL,
      target TEXT NOT NULL,
      first_at INTEGER NOT NULL,
      last_at INTEGER NOT NULL,
      resolved_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS operational_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS supplier_budget_ledger (
      order_id TEXT PRIMARY KEY REFERENCES orders(id),
      mode TEXT NOT NULL,
      day_utc TEXT NOT NULL,
      amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
      state TEXT NOT NULL CHECK(state IN ('reserved','spent','released')),
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS supplier_budget_day ON supplier_budget_ledger(mode, day_utc, state);

    CREATE TABLE IF NOT EXISTS daily_visits (
      date_key TEXT PRIMARY KEY,
      pv_count INTEGER NOT NULL DEFAULT 0,
      uv_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS daily_unique_visitors (
      date_key TEXT NOT NULL,
      visitor_id TEXT NOT NULL,
      first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (date_key, visitor_id)
    );

    CREATE TABLE IF NOT EXISTS analytics_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      visitor_id TEXT NOT NULL DEFAULT '',
      session_id TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL DEFAULT 'pageview',
      event_name TEXT NOT NULL DEFAULT '',
      page_path TEXT NOT NULL DEFAULT '/',
      target_slug TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'home',
      referrer TEXT NOT NULL DEFAULT '',
      referrer_domain TEXT NOT NULL DEFAULT '直接访问',
      utm_source TEXT NOT NULL DEFAULT '',
      ip_masked TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      device_type TEXT NOT NULL DEFAULT 'desktop',
      os_name TEXT NOT NULL DEFAULT '',
      browser_name TEXT NOT NULL DEFAULT '',
      screen_size TEXT NOT NULL DEFAULT '',
      meta_json TEXT NOT NULL DEFAULT '{}',
      date_key TEXT NOT NULL DEFAULT '',
      hour_key INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_analytics_date_type ON analytics_events(date_key, event_type);
    CREATE INDEX IF NOT EXISTS idx_analytics_created ON analytics_events(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_analytics_visitor ON analytics_events(visitor_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_analytics_category ON analytics_events(date_key, category);

    INSERT OR IGNORE INTO operational_settings VALUES ('spending_paused', 'false');
    INSERT OR IGNORE INTO migrations VALUES (1, strftime('%Y-%m-%dT%H:%M:%fZ','now'));
  `)

  const shopCols = new Set(db.prepare('PRAGMA table_info(shops)').all().map(c => c.name))
  for (const [col, def] of [
    ['contact_telegram', "TEXT NOT NULL DEFAULT ''"],
    ['contact_qq', "TEXT NOT NULL DEFAULT ''"],
    ['contact_wechat', "TEXT NOT NULL DEFAULT ''"],
    ['contact_x', "TEXT NOT NULL DEFAULT ''"],
    ['payout_method', "TEXT NOT NULL DEFAULT ''"],
    ['payout_usdt_network', "TEXT NOT NULL DEFAULT 'arb'"],
    ['payout_usdt_address', "TEXT NOT NULL DEFAULT ''"],
    ['payout_alipay_account', "TEXT NOT NULL DEFAULT ''"],
    ['payout_alipay_name', "TEXT NOT NULL DEFAULT ''"],
  ]) {
    if (!shopCols.has(col)) {
      db.exec(`ALTER TABLE shops ADD COLUMN ${col} ${def}`)
    }
  }

  const orderCols = new Set(db.prepare('PRAGMA table_info(orders)').all().map(c => c.name))
  if (!orderCols.has('delivered_at')) {
    db.exec('ALTER TABLE orders ADD COLUMN delivered_at TEXT')
  }

  return db
}

export function transaction(db, work) {
  if (db.isTransaction) {
    const sp = `sp_${++savepointSeq}`
    db.exec(`SAVEPOINT ${sp}`)
    try {
      const result = work()
      db.exec(`RELEASE ${sp}`)
      return result
    } catch (error) {
      db.exec(`ROLLBACK TO ${sp}`)
      db.exec(`RELEASE ${sp}`)
      throw error
    }
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
