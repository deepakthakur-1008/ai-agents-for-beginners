# Build plan

**Goal:** one simple app where a small business can chat with customers on WhatsApp, sell from its own
website, and run everything in between. It must be usable on day one without any Meta account.

## Decisions

| Decision | Choice | Why |
|---|---|---|
| WhatsApp connection | Official Cloud API, direct to Meta | No middleman fee, no ban risk |
| First run | **Practice mode** with a pretend customer phone | You can try everything before you have a Meta account |
| Going live | A guided screen that tests each step and connects the webhook for you | Setup is the hardest part of the WhatsApp API |
| Store | Built in, with a snippet for a website you already have | Works whether or not you have a site |
| Server | One Node.js program with its database in one file | One thing to install, one thing to host |
| Money | Prices are always worked out on the server | A shopper cannot change a price |
| Message costs | One reply per customer message, and a free-reply counter | Replies are no longer unlimited and free |
| Customer identity | Phone number **or** WhatsApp username ID | Customers can hide their number now |

## What gets built

**1. Chats** – shared inbox, search, labels, notes, pin, archive, star, assign to a teammate; text, photos,
videos, voice notes, files, stickers, location, contacts, reactions, replies, forward; buttons, menus, link
buttons, product cards; templates; quick replies; 24-hour countdown; voice calls.

**2. Website store** – product pages, search, cart, coupons, checkout, phone check by WhatsApp code, order
tracking, chat button, "Order on WhatsApp", and an embed snippet.

**3. Orders** – new, confirmed, packed, shipped, delivered; payment links, UPI, cash on delivery; a WhatsApp
update to the customer at each step.

**4. Marketing** – broadcasts to people who agreed, templates, coupons, delivery and read results.

**5. Automatic replies** – welcome menu, browse and buy in chat, track my order, talk to a person, away
message, keyword replies, cart reminders, review requests, STOP and START.

**6. Reports and settings** – sales, messages, reply time, estimated Meta cost, team logins, business profile.

## How it fits together

```
 Customer's WhatsApp ──► Meta Cloud API ──► /webhooks/whatsapp ─┐
                                                                ├─► core/ (chats, orders, bot, broadcasts) ─► database
 Shopper on website ───► /shop ─────────────────────────────────┤
 You and your team ────► /admin ────────────────────────────────┘
```

In practice mode a simulator stands in for Meta. It produces the same webhook messages Meta does, so the
same code runs in both modes.

- `core/` – business logic, no server-specific code
- `server/` – web server, login, files, encryption
- `web/` – the admin app, the store, and the practice phone
- `tests/` – automated checks, including every message format against Meta's published specification

## Left out on purpose

- **Groups** – needs an Official Business Account and allows only 8 people.
- **Paying inside WhatsApp** – India and Brazil only, and Meta must approve each business. Payment links work everywhere.
- **Status, Channels, polls, deleting sent messages** – Meta does not offer them to apps.
- **AI-written replies** – allowed by Meta for customer service, and a good next step once the basics are in use.
