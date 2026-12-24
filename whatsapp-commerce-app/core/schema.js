/** Each entry upgrades the database by one version. Never edit an entry that has shipped; add a new one. */
const MIGRATIONS = [
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE users (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'agent', active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  -- Browsers that get notifications while the app is closed: where to send them, and what seals them.
  CREATE TABLE devices (
    session TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL
  );

  -- wa_id is the phone number. bsuid is Meta's ID for customers who hide their number behind a username.
  CREATE TABLE contacts (
    id TEXT PRIMARY KEY, wa_id TEXT UNIQUE, bsuid TEXT UNIQUE, username TEXT,
    profile_name TEXT, name TEXT, email TEXT, address TEXT, notes TEXT,
    updates_opt_in INTEGER NOT NULL DEFAULT 0, marketing_opt_in INTEGER NOT NULL DEFAULT 0,
    opt_in_source TEXT, opt_in_at INTEGER, opted_out_at INTEGER,
    call_permission_until INTEGER, call_permission_at INTEGER,
    blocked INTEGER NOT NULL DEFAULT 0, source TEXT, demo INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE labels (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, color TEXT NOT NULL);
  CREATE TABLE contact_labels (
    contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
    PRIMARY KEY (contact_id, label_id)
  );

  CREATE TABLE conversations (
    id TEXT PRIMARY KEY, contact_id TEXT NOT NULL UNIQUE REFERENCES contacts(id) ON DELETE CASCADE,
    last_message_id TEXT, last_message_at INTEGER, last_inbound_at INTEGER, last_agent_at INTEGER,
    unread INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
    muted INTEGER NOT NULL DEFAULT 0, needs_human INTEGER NOT NULL DEFAULT 0, waiting_since INTEGER, assigned_to TEXT,
    bot_paused_until INTEGER, flow TEXT, referral TEXT, free_until INTEGER, away_sent_at INTEGER,
    ai_plan TEXT, -- when the AI will answer, while a question is open
    suggestion TEXT, -- the reply the AI thought of last, and the message it answers
    created_at INTEGER NOT NULL
  );
  CREATE INDEX conversations_recent ON conversations(archived, pinned DESC, last_message_at DESC);
  -- A customer waits for a person from the message that nothing else could answer.
  CREATE TRIGGER conversations_waiting AFTER UPDATE OF needs_human ON conversations WHEN new.needs_human != old.needs_human BEGIN
    UPDATE conversations SET waiting_since = iif(new.needs_human, new.last_inbound_at, NULL) WHERE id = new.id;
  END;

  CREATE TABLE messages (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    wamid TEXT UNIQUE, direction TEXT NOT NULL, type TEXT NOT NULL, content TEXT NOT NULL, text TEXT,
    reply_to TEXT, status TEXT, error TEXT, sent_by TEXT, campaign_id TEXT, category TEXT, billable INTEGER,
    customer_reaction TEXT, our_reaction TEXT, starred INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
    edited INTEGER NOT NULL DEFAULT 0, revoked INTEGER NOT NULL DEFAULT 0,
    waited INTEGER, -- how long the customer had waited for this answer, in milliseconds
    studied INTEGER NOT NULL DEFAULT 0, -- the AI has looked at this answer for something to learn
    created_at INTEGER NOT NULL, sent_at INTEGER, delivered_at INTEGER, read_at INTEGER
  );
  CREATE INDEX messages_thread ON messages(conversation_id, created_at);
  CREATE INDEX messages_time ON messages(created_at);
  CREATE INDEX messages_campaign ON messages(campaign_id) WHERE campaign_id IS NOT NULL;
  CREATE INDEX messages_starred ON messages(created_at) WHERE starred = 1;
  CREATE INDEX messages_ai ON messages(created_at) WHERE sent_by = 'ai';
  -- The words of every message, to find how a question was answered before. Signs above and below letters belong to a word, as in Hindi.
  CREATE VIRTUAL TABLE message_words USING fts5(text, content = 'messages', content_rowid = 'seq', tokenize = "porter unicode61 remove_diacritics 2 categories 'L* N* Co M*'");
  CREATE TRIGGER message_words_added AFTER INSERT ON messages BEGIN
    INSERT INTO message_words (rowid, text) VALUES (new.seq, new.text);
  END;
  CREATE TRIGGER message_words_removed AFTER DELETE ON messages BEGIN
    INSERT INTO message_words (message_words, rowid, text) VALUES ('delete', old.seq, old.text);
  END;
  CREATE TRIGGER message_words_changed AFTER UPDATE OF text ON messages BEGIN
    INSERT INTO message_words (message_words, rowid, text) VALUES ('delete', old.seq, old.text);
    INSERT INTO message_words (rowid, text) VALUES (new.seq, new.text);
  END;
  -- A delivery receipt can arrive before we have saved the message ID it belongs to.
  -- News about messages that are not here yet, because WhatsApp promises no order.
  CREATE TABLE early_news (wamid TEXT NOT NULL, event TEXT NOT NULL, received_at INTEGER NOT NULL);
  CREATE INDEX early_news_of ON early_news(wamid);

  CREATE TABLE media (
    id TEXT PRIMARY KEY, mime TEXT NOT NULL, filename TEXT, size INTEGER NOT NULL,
    is_public INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  -- Files already uploaded to Meta, so the same photo is not uploaded for every customer. Only the number they were uploaded for can send them.
  CREATE TABLE meta_uploads (source TEXT NOT NULL, number TEXT NOT NULL, meta_id TEXT NOT NULL, uploaded_at INTEGER NOT NULL, PRIMARY KEY (source, number));

  CREATE TABLE quick_replies (id TEXT PRIMARY KEY, shortcut TEXT NOT NULL UNIQUE COLLATE NOCASE, text TEXT NOT NULL);
  CREATE TABLE rules (
    id TEXT PRIMARY KEY, keywords TEXT NOT NULL, reply TEXT NOT NULL,
    menu_label TEXT, -- also offered as a choice in the chat menu
    person INTEGER NOT NULL DEFAULT 0, -- the reply is only the start, someone from the team goes on
    enabled INTEGER NOT NULL DEFAULT 1, used INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );

  -- What the AI goes by: the shop's policy, and answers that the owner approved.
  CREATE TABLE policies (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, text TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'ready', -- 'reading' a file, 'check' until the owner has looked at what was read, or 'failed'
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE answers (
    id TEXT PRIMARY KEY, question TEXT NOT NULL, answer TEXT NOT NULL,
    status TEXT NOT NULL, -- 'new', 'approved' or 'dismissed'
    demo INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE ai_use (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, outcome TEXT NOT NULL, conversation_id TEXT,
    model TEXT, cost REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL -- cost in US dollars
  );
  CREATE INDEX ai_use_time ON ai_use(created_at);

  CREATE TABLE products (
    id TEXT PRIMARY KEY, sku TEXT NOT NULL UNIQUE COLLATE NOCASE, slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL, description TEXT, price INTEGER NOT NULL, compare_at INTEGER, stock INTEGER,
    category TEXT, options TEXT, image TEXT, images TEXT, active INTEGER NOT NULL DEFAULT 1,
    sort INTEGER NOT NULL DEFAULT 0, demo INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE coupons (
    code TEXT PRIMARY KEY COLLATE NOCASE, kind TEXT NOT NULL, value INTEGER NOT NULL DEFAULT 0,
    min_total INTEGER NOT NULL DEFAULT 0, max_uses INTEGER, used INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER, active INTEGER NOT NULL DEFAULT 1, demo INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE TABLE carts (
    id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, contact_id TEXT REFERENCES contacts(id) ON DELETE CASCADE,
    items TEXT NOT NULL, coupon TEXT, status TEXT NOT NULL DEFAULT 'open', source TEXT NOT NULL,
    reminded_at INTEGER, order_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE orders (
    id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE,
    contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    status TEXT NOT NULL, payment_method TEXT NOT NULL, payment_status TEXT NOT NULL,
    payment_ref TEXT, payment_url TEXT, payment_url_at INTEGER, items TEXT NOT NULL, subtotal INTEGER NOT NULL,
    discount INTEGER NOT NULL DEFAULT 0, coupon TEXT, shipping INTEGER NOT NULL DEFAULT 0,
    tax INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL, currency TEXT NOT NULL,
    address TEXT, note TEXT, courier TEXT, tracking_number TEXT, tracking_url TEXT,
    source TEXT NOT NULL, attempt TEXT, rating INTEGER, demo INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE INDEX orders_recent ON orders(created_at DESC);
  CREATE INDEX orders_attempt ON orders(attempt) WHERE attempt IS NOT NULL;
  CREATE INDEX orders_contact ON orders(contact_id);
  CREATE TABLE order_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, detail TEXT, by TEXT, created_at INTEGER NOT NULL
  );

  CREATE TABLE templates (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, language TEXT NOT NULL, category TEXT NOT NULL,
    status TEXT NOT NULL, components TEXT NOT NULL, meta_id TEXT, reason TEXT, starter TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE (name, language)
  );
  CREATE TABLE campaigns (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, template_id TEXT NOT NULL, variables TEXT NOT NULL, audience TEXT NOT NULL,
    status TEXT NOT NULL, scheduled_at INTEGER, started_at INTEGER, finished_at INTEGER,
    created_by TEXT, created_at INTEGER NOT NULL
  );
  CREATE TABLE campaign_recipients (
    campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    contact_id TEXT NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'waiting', message_id TEXT, error TEXT,
    PRIMARY KEY (campaign_id, contact_id)
  );

  CREATE TABLE jobs (
    id TEXT PRIMARY KEY, key TEXT UNIQUE, kind TEXT NOT NULL, run_at INTEGER NOT NULL, payload TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, error TEXT
  );
  CREATE INDEX jobs_due ON jobs(run_at);
  CREATE TABLE calls (
    id TEXT PRIMARY KEY, meta_id TEXT UNIQUE, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    message_id TEXT, direction TEXT NOT NULL, status TEXT NOT NULL, handled_by TEXT,
    source TEXT, -- the button or link the customer called from
    started_at INTEGER NOT NULL, connected_at INTEGER, ended_at INTEGER,
    done_at INTEGER, -- a missed call that someone has dealt with
    flagged INTEGER NOT NULL DEFAULT 0, -- this missed call is why the chat is waiting for an answer
    replied_at INTEGER, -- when the "sorry we missed you" message went out
    recording TEXT
  );
  CREATE INDEX calls_recent ON calls(started_at DESC);
  CREATE INDEX calls_chat ON calls(conversation_id, started_at);
  CREATE INDEX calls_open ON calls(status) WHERE status IN ('ringing', 'active');
  CREATE TABLE otps (
    phone TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL
  );
  CREATE TABLE alerts (
    id TEXT PRIMARY KEY, key TEXT UNIQUE, level TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  `,
];

export function migrate(db) {
  const current = db.get('PRAGMA user_version').user_version;
  for (let version = current; version < MIGRATIONS.length; version++) {
    db.tx(() => {
      db.exec(MIGRATIONS[version]);
      db.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
}
