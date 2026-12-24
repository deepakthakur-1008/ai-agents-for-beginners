# Research: messaging platforms, the WhatsApp API, and selling with it

Researched 24 December 2026. Meta's docs site could not be opened directly from the build
environment, so facts marked **[Meta]** come from search results quoting Meta's own pages, plus
[Meta's published API specification](https://github.com/facebook/openapi), which was read in full.
Facts marked **[vendor]** come from companies that sell WhatsApp tools. Treat those as rough.

## The short version

1. **WhatsApp is the right main channel** for most of the world outside the US, China, Japan, Taiwan and Korea.
2. **Use the official WhatsApp Cloud API.** Unofficial libraries can get your number banned.
3. **Most everyday WhatsApp features are open to an app like this one**, plus some that personal WhatsApp
   does not have, such as buttons and menus. Status, Channels, polls, and deleting a sent message are not.
4. **Three recent changes matter**, and older guides get them wrong:
   - Since **1 October 2026** replies are no longer unlimited and free. Each business number gets
     1,000 free replies a month, then pays per message.
   - Customers can now hide their phone number behind a **username**, so an app must not assume it has one.
   - **Marketing messages are not delivered to US (+1) numbers** at all.

## 1. Best messaging platforms compared

| Platform | Rough monthly users | Can the business message first? | Selling features | Best for |
|---|---|---|---|---|
| **WhatsApp** | 3 billion+ | Yes, with opt-in and an approved template | Catalog, cart, order messages, forms, payments (India, Brazil) | India, Latin America, Europe, Middle East, Africa, SE Asia |
| **Telegram** | about 1 billion | No, the customer starts the bot | Bots, mini apps, payments. Free to use | Tech and community audiences |
| **WeChat** | about 1.4 billion | No, the customer follows you | Mini-programs and WeChat Pay | Mainland China |
| **Messenger / Instagram** | about 1 billion for Messenger | Mostly replies only | Product tags, ads that open chats | Brands that already sell on social |
| **LINE** | about 180 million | No, the customer adds you | Rich menus, mini apps, LINE Pay | Japan, Taiwan, Thailand |
| **RCS** | Built into Android and recent iPhones | Yes, through an approved agent | Brand badge, carousels, buttons | US, and as an upgrade from SMS |
| **SMS** | Every phone | Yes, from a registered sender | Text only | Backup, login codes |

User counts other than WhatsApp's come from secondary sources and vary between them.

### Ready-made WhatsApp tools

These sit on top of the same Meta API. You pay Meta's message fees either way.

| Option | What it costs on top of Meta's fees |
|---|---|
| **Direct to Meta (this app)** | Nothing |
| 360dialog | From €49 a month per number |
| Twilio | $0.005 per message |
| Wati | From $69 a month, plus its own message rates |
| AiSensy, Interakt, Gupshup | Monthly plan, a per-message markup, or both |

What the good ones have in common, and so what this app includes: a shared team inbox, broadcasts,
templates, automatic replies, a menu bot, cart recovery, order updates, labels, and reports.

## 2. What the WhatsApp API can and cannot do

| WhatsApp feature | Through the API | Notes |
|---|---|---|
| Text with **bold**, _italic_, lists | Yes | 4,096 characters |
| Photos, videos, documents | Yes | 5 MB, 16 MB, 100 MB |
| Voice notes, audio | Yes | 16 MB. Voice notes must be Ogg/Opus |
| Stickers, location, contact cards | Yes | |
| Reply to a message, emoji reactions | Yes | |
| Sent, delivered and read ticks | Yes | Read ticks depend on the customer's privacy setting |
| "Typing…" shown to the customer | Yes | You cannot see when the *customer* is typing |
| Block a customer | Yes | |
| Voice calls | Yes | Must be switched on; calling out needs the customer's permission |
| Broadcasts | Yes | Approved templates, to people who opted in |
| Buttons, list menus, link buttons, carousels, forms | Yes | **API only.** Personal WhatsApp cannot send these |
| Groups | Barely | Needs an Official Business Account, 8 people maximum |
| Edit or delete a message you sent | No | You can hide it in your own inbox |
| Status, Channels, Communities, polls, view-once, disappearing, live location | No | Not offered by Meta |
| Customer's photo, "last seen", "online" | No | Private |

## 3. Selling on a website with the WhatsApp API

| Idea | How it works | In this app |
|---|---|---|
| Chat button on the website | Opens WhatsApp with a message already typed | Yes, plus a snippet for any existing site |
| "Order on WhatsApp" | The cart travels into the chat, the bot confirms it | Yes |
| Order updates | Confirmed, packed, shipped, delivered | Yes, automatic |
| Cart recovery | Reminder when someone leaves without paying | Yes |
| Product cards and carousels in chat | Customer taps "Buy now" without leaving WhatsApp | Yes |
| Meta catalog and in-chat cart | Products synced to Meta, customer sends you a cart | Yes, using the product feed |
| Login or number check by code | One-time code sent on WhatsApp | Yes |
| Offers and coupons | Broadcast to customers who agreed | Yes |
| Payment | Payment link, UPI, cash on delivery | Yes |
| Pay inside WhatsApp | India and Brazil only, needs Meta approval | Not yet |
| Ads that open a chat | Meta ads; replies are free for 72 hours | Ad source is recorded on the chat |
| Review requests | Ask for a rating after delivery | Yes |

About 70% of online carts are abandoned (Baymard Institute). WhatsApp vendors report winning back 15–30%
of them, against 2–5% by email **[vendor]**. Expect less until you have measured your own.

## 4. Rules to build around

- **24-hour window [Meta].** When a customer messages you, you can reply freely for 24 hours. After that
  you need an approved template.
- **Opt-in [Meta].** You need permission before you message someone first, and you must stop when they ask.
- **Daily limit [Meta].** New accounts can start chats with 250 people per 24 hours. Verifying the business
  raises it to 2,000, then 10,000, 100,000 and unlimited as quality stays high.
- **AI assistants.** Meta banned general-purpose chatbots in January 2026. A bot that serves your own
  customers is allowed.
- **India [Meta].** Sellers must publish legal and grievance contact details.

## 5. What Meta charges

Charged per delivered message, by type and by the customer's country.

| Type | Used for | US list rate | India list rate |
|---|---|---|---|
| Marketing | Offers, cart reminders | $0.025, not delivered to US numbers | ₹0.8631 |
| Utility | Order and delivery updates | $0.0034 | ₹0.115 |
| Authentication | Login codes | $0.0034 | ₹0.115 |
| Service | Your replies in the 24-hour window | First 1,000 a month free, then $0.0034 | First 1,000 free, then ₹0.115 |

Rates are third-party copies of Meta's rate card and exclude tax. Check
[Meta's pricing page](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)
before budgeting. **Without a payment method on your Meta account, replies stop being delivered once the
1,000 free ones are used.**

*Example, India, 500 orders a month:* 1,500 order updates (₹173), 2,000 offers (₹1,726) and 1,800 replies
(₹92) come to about **₹1,990**.

## Sources

**Meta:** [API specification](https://github.com/facebook/openapi) ·
[Pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) ·
[October 2026 pricing change](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages) ·
[Messaging limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits.md) ·
[US marketing block](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/marketing-templates/per-user-limits.md) ·
[Usernames and user IDs](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids/) ·
[Groups](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/) ·
[Calling](https://developers.facebook.com/documentation/business-messaging/whatsapp/calling) ·
[Media limits](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media.md) ·
[Catalogs](https://developers.facebook.com/documentation/business-messaging/whatsapp/catalogs/catalogs-overview) ·
[Payments in India](https://developers.facebook.com/documentation/business-messaging/whatsapp/payments/payments-in/overview) ·
[Payments in Brazil](https://developers.facebook.com/documentation/business-messaging/whatsapp/payments/payments-br/overview/) ·
[Opt-in](https://developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in) ·
[Business policy](https://whatsappbusiness.com/policy/) ·
[Changelog](https://developers.facebook.com/documentation/business-messaging/whatsapp/changelog) ·
[Graph API v27.0](https://developers.facebook.com/blog/post/2026/11/04/introducing-graph-api-v27-and-marketing-api-v27/)

**Other:** [Provider price comparison, by 360dialog](https://360dialog.com/blog/whatsapp-api-pricing-comparison/) ·
[Business messaging apps compared](https://chatmitra.com/blog/business-messaging-apps/) ·
[Messaging app user counts](https://explodingtopics.com/blog/messaging-apps-stats) ·
[WhatsApp user figures](https://wizmessage.com/blog/whatsapp-business-statistics) ·
[India rates](https://digitaltoolbox.in/blog/whatsapp-business-api-pricing-india/) ·
[US rates and markups](https://reflektlab.ai/blog/whatsapp-business-api-pricing/) ·
[Cart recovery figures](https://www.dondy.net/post/whatsapp-abandoned-cart-recovery-for-shopify-the-complete-guide-with-benchmarks) ·
[AI policy guide](https://www.alibabacloud.com/help/en/chatapp/use-cases/whatsapp-ai-policy-2026-guide)
