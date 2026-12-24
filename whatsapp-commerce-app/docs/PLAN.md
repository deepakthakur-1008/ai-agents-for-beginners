# Plan and design

**Goal:** one simple app where a small business can chat with customers on WhatsApp, sell from its own website, and
run everything in between. It must be useful on day one, without an account at Meta.

Everything in this plan is built. [REPORT.md](REPORT.md) says what was tested and what could come next.

## Decisions

| Decision | Choice | Why |
|---|---|---|
| WhatsApp connection | Official Cloud API, direct to Meta | No middleman fee, no risk of a ban |
| WhatsApp comes later | The shop opens and closes on its own switch. WhatsApp is a second switch | You can sell before WhatsApp is connected, and connect it on any day |
| First run | **Practice mode** with a phone that plays the customer | You can try everything before anything is real |
| Practice and real | Kept strictly apart: customers, orders, stock, codes, reports | Trying something out never reaches a real customer |
| Connecting | A guided page that tests each step and connects itself at Meta | Setup is the hardest part of the WhatsApp API |
| Store | Built in, with a snippet for a website you already have | Works whether or not you have a site |
| Server | One Node.js program with its database in one file | One thing to install, one thing to host, one file to back up |
| Money | Every price is worked out on the server, and checked again before the order is placed | A shopper cannot change a price, and never pays another one than they saw |
| Message costs | One reply per customer message, a counter for free replies | Replies are no longer unlimited and free |
| Customer identity | Phone number **or** WhatsApp user ID | Customers can hide their number now |
| AI | Claude, with your own account. Off until you add a key, first as suggestions | You decide what customers read, and see what it costs |
| What the AI may say | Only what it finds in your policy, products, orders and earlier answers. It hands over the rest | A made-up promise is worse than no answer |
| Calls | Straight between WhatsApp and your browser | No phone system needed |

## What is in it

**1. Chats.** Shared inbox, search, labels, notes, pin, archive, star, assign to a colleague. Text, photos, videos,
voice messages, files, stickers, location, contacts, reactions, replies, forward. Buttons, menus, link buttons, product
cards. Templates, saved replies, a countdown of the 24 hours.

**2. Calls.** Take and make voice calls, ask for permission, call button and call link, opening hours, missed calls,
several callers at once, recording with an announcement and an end date.

**3. AI replies.** Suggest or answer, always or only when you are closed or late. Company policy as text, PDF, Word or
photo. Looks up how your team answered the same question before, and you keep the best answers. A monthly limit in
dollars, and a page to try it out.

**4. Website store.** Product pages, search, cart, offer codes, checkout, phone check by WhatsApp code, order tracking,
chat button, "Order on WhatsApp", and a snippet for another website.

**5. Orders.** New, confirmed, packed, shipped, delivered. Payment links, UPI, cash on delivery. An update to the
customer at each step, by itself with WhatsApp and with one tap without it.

**6. Marketing.** Broadcasts to people who agreed, templates, offer codes, delivery and read results. Slows down when
WhatsApp asks for it.

**7. Automatic replies.** Welcome menu, browse and buy in the chat, track my order, talk to a person, away message,
keyword replies, cart reminders, review requests, STOP and START.

**8. Reports, team and settings.** Sales, messages, answer times, Meta's costs, sign-ins for colleagues, business
profile, notifications on phones and computers, backup.

## How it fits together

```
 Customer's WhatsApp ──► Meta Cloud API ──► /webhooks/whatsapp ─┐
                                                                ├─► core/ (chats, orders, bot, AI, calls) ─► database
 Shopper on website ───► /shop ─────────────────────────────────┤
 You and your team ────► /admin ────────────────────────────────┘
```

In practice mode a simulator stands in for Meta. It produces the same webhook messages Meta does, so the same code
runs in both modes.

- `core/` – business logic, without anything that belongs to one kind of server
- `server/` – web server, sign-in, files, encryption, backup
- `web/` – the pages for the team, the store, and the practice phone
- `tests/` – automatic tests, including every message format against Meta's published specification

## Left out on purpose

- **Groups.** They need an Official Business Account and allow only 8 people.
- **Paying inside WhatsApp.** India and Brazil only, and Meta must approve each business. Payment links work everywhere.
- **Video calls.** Meta lists them as not ready yet.
- **Status, Channels, polls, deleting sent messages.** Meta does not offer them to apps.
