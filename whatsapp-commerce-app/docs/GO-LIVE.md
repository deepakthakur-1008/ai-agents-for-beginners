# From trying it out to a real shop

Take the steps in this order. **WhatsApp can wait.** Your website, products, orders and payments work without it,
and you can connect it on any later day.

| Step | You need | Takes about |
|---|---|---|
| [1. Put the app online](#1-put-the-app-online) | A GitHub account and a card for the hosting | 15 minutes |
| [2. Open your shop](#2-open-your-shop) | Your products and how customers pay | As long as you like |
| [3. Connect WhatsApp](#3-connect-whatsapp-later) | A Facebook account and a phone number that is not on WhatsApp | An hour |
| [4. Extras](#4-extras) | Only what you want: AI replies, calls, notifications | 10 minutes each |

## 1. Put the app online

Customers and WhatsApp need an address that starts with https, on a computer that is always on. A hosting service
gives you both.

### The easy way: Render

It costs about 7 dollars a month for the server, plus 0.25 dollars for the disk that keeps your data.
Check [Render's prices](https://render.com/pricing) first.

1. Make an account at [render.com](https://render.com) and connect your GitHub account to it.
2. Press **New**, then **Blueprint**, and choose the repository that has this app.
3. Render asks for the path of the blueprint file. Enter `whatsapp-commerce-app/render.yaml`.
4. Confirm. The first start takes a few minutes.
5. Open the new service and look at its **Logs**. You see your address and a **setup code** there.
6. Open the address with `/admin` at the end, type in the setup code, and make your account.

If the blueprint does not work, press **New**, then **Web Service**, choose the repository, and fill in this:

| Field | Value |
|---|---|
| Root directory | `whatsapp-commerce-app` |
| Language | Docker |
| Instance type | Starter. The free one has no disk, so your data would be lost at each restart |
| Disk, mount path | `/data` |
| Disk, size | 1 GB is plenty to start |
| Health check path | `/healthz` |

*The container behind these steps is tested. The buttons at Render could not be tried from where this app was
built, so their names may differ a little.*

### Your own address, such as shop.example.com

Add the domain in Render's settings and follow what it says about DNS. Then add an environment variable called
`PUBLIC_URL` with the full address, for example `https://shop.example.com`. Links in your messages use it.

### Another host

Any service that runs a Dockerfile and keeps a disk works, for example Railway: set the root directory to
`whatsapp-commerce-app`, attach a volume at `/data`, and make a public domain. Run **one** copy of the app, not
several. 512 MB of memory is enough. Vercel, Netlify and similar services do not work, because they keep no disk.

### Your own server

You need Docker, a domain that points to the server, and open ports 80 and 443. In the app's folder:

```bash
echo "DOMAIN=shop.example.com" > .env
docker compose up -d --build
docker compose logs shop        # shows the setup code
```

This also gets the https certificate and renews it.

If you already run a proxy such as nginx, start the app with `PUBLIC_URL` and `TRUST_PROXY=1`, pass on
`X-Forwarded-For` and `X-Forwarded-Proto`, allow uploads of 100 MB, and switch off buffering for `/api/events`.

## 2. Open your shop

The Home page has a list that ticks itself off: your products, how customers pay, your address and returns, opening
hours. When it looks right, press **Open my shop**. Practice data moves out of the way.

- **Cash on delivery** and **UPI** need no sign-up. With UPI you check yourself that the money arrived.
- **Razorpay** (India) and **Stripe** (most countries) mark orders as paid by themselves. **Settings, Payments** shows
  which keys to copy and which webhook to add.
- **Already have a website?** **Settings, Links and QR codes** gives you one line
  of code that adds a chat button to it.
- Without WhatsApp, orders arrive in the app. You can send an update with one tap from your own WhatsApp.

Read your privacy page (`/shop/privacy`) and returns page (`/shop/returns`) once. They are written from your settings,
and they are not legal advice.

## 3. Connect WhatsApp (later)

Open **Settings, Connection**. The app takes you through seven steps and tests everything before it goes live. You can
stop at any step and go on another day. What to have ready:

| What | Where it comes from |
|---|---|
| A phone number | A new one is easiest. A number that is on WhatsApp must be deleted there first, and its chats go with it |
| Phone number ID, Messaging account ID | Your app at [Meta for Developers](https://developers.facebook.com/apps), WhatsApp, API Setup |
| App ID, App secret | The same Meta app, App settings, Basic |
| A permanent access token | [System users](https://business.facebook.com/latest/settings/system_users) in Meta's business settings |

Paste these into the app only. Never send them in a chat or an email.

**What people most often miss**

- **Publish the Meta app.** Until then Meta keeps your customers' messages back. It needs your privacy address, which
  the app shows you.
- **Add a card at Meta.** Without one, messages that cost money are not delivered, and neither are replies after the
  first 1,000 in a month.
- **Send your templates for approval**, under **Marketing, Message templates**. Order updates to people who have not
  written for 24 hours need them.
- **Verify your business** at Meta to write first to more than 250 people a day.

After going live, write to your number from another phone. The message should show up under Chats at once.

## 4. Extras

**AI replies.** Open **Automations, AI replies**. You need a key from the [Claude Console](https://platform.claude.com),
which has its own billing. Write down your company policy or upload it, ask a few test questions, and start with
**Suggest replies**: the AI writes, you send. Switch to **Answer customers** when you like what you read. In the EU,
customers must be told that they are talking to an AI, so keep the text under **What it says about itself**.

> The model it starts with, Claude Opus 5.6, needs an Anthropic account with the normal 30 days of data retention. If
> your account keeps data for a shorter time, choose Claude Sonnet 5.6. If a model declines a question, another Claude
> model answers it.

**Calls.** Open **Settings, Calls** once WhatsApp is connected. Meta asks for a messaging limit of at least 2,000, which
comes with verifying your business. Customers can call you in every country. WhatsApp does not let business numbers
from the US, Canada, Egypt, Vietnam and Nigeria call customers. Before you switch on recording, check what the law
says about it where you and your customers live.

**Notifications.** Open **Settings, Notifications** on each device and switch them on. On an iPhone, first add the app to
the Home Screen from the share menu. This needs the https address from step 1.

## 5. Keep it safe

**Backups.** The page **Settings, Backup and practice data** has a button that downloads everything in one file. Do this
every week and before every update. Render also makes a copy of the disk each day.

**Putting a backup back**

1. Stop the app, and empty its data folder (`data`, or `/data` in a container). Keep the file `secret.key` if you still
   have it.
2. Unpack the backup into that folder: `tar xzf chatshop-backup-2026-12-24.tar.gz -C data`
3. Start the app and sign in as before.

The keys for WhatsApp, payments and the AI are locked with `secret.key`, which is left out of the backup on purpose.
Without it, the app tells you which keys to type in again.

**Forgotten password.** On the sign-in page, the owner presses **I am the owner** and types in the setup code. The app
shows a new code in its log each time it starts. For everyone else, the owner sets a new one under **Settings, Team**.

**Updates.** Download a backup. Then let the host build the newest version, or run `git pull` and
`docker compose up -d --build` on your own server. The database adjusts itself.

## 6. When something does not work

| What you see | What to do |
|---|---|
| Messages from customers do not arrive | Is the Meta app published? Then press **Test the connection** under Settings, Connection |
| "More than 24 hours have passed" | Send an approved template instead |
| Replies stop in the middle of the month | The 1,000 free replies are used up. Add a card at Meta |
| An offer did not reach someone in the US | WhatsApp does not deliver marketing messages to US numbers |
| Everything is gone after a restart | The host has no disk at `/data`. See step 1 |
| "ChatShop is already running" | It runs in another window. Open the address that is shown, or close that window first |
| "Another program is already using port …" | Take `PORT` out of your settings. The app then finds a free port by itself |
| Notifications do not come | They need https. On an iPhone, open the app from the Home Screen |

If a message fails, the reason stands below it in the chat, with what you can do about it.
