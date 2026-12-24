# ChatShop

Chat with customers on WhatsApp, sell from your own website, and run every order, all in one simple app.

**It works without WhatsApp from the first minute.** A practice phone plays the customer, so you can try everything.
Your website, orders and payments can open for real customers right away, and you connect WhatsApp when you are ready.

![A chat with a customer, with their orders next to it](docs/images/chats.webp)

## Try it

1. Install [Node.js](https://nodejs.org), version 22.13 or newer.
2. On Windows, double-click **start-windows.bat** in this folder. It downloads what is missing, starts the app and opens
   it in your browser. If Windows asks about the network, the app works on this computer with either answer.

   On other computers, run this in the folder, then open <http://localhost:3000/admin>:

   ```bash
   npm install
   npm start
   ```

3. Make your account, and start with the sample shop.
4. Press **Open the practice phone**, write something as a customer, and answer it.

![The practice phone on the right plays the customer](docs/images/practice.webp)

## What it does

| | |
|---|---|
| **Chats** | One inbox for the whole team. Text, photos, videos, voice messages, files, stickers, location, contacts, buttons, menus, product cards. Reply, react, forward, star, search, labels, notes, assign |
| **Calls** | Voice calls in the browser, call button, call link, missed calls, opening hours, recording |
| **AI replies** | Suggests or sends answers from your company policy, products, orders and earlier chats. Hands over to a person when it is not sure |
| **Website** | Shop with search, cart, offer codes, checkout and order tracking. Or a chat button for the website you have |
| **Orders** | From new to delivered, with an update to the customer at each step. Cash on delivery, UPI, Razorpay, Stripe |
| **Marketing** | Broadcasts to people who agreed, templates, offer codes, delivered and read counts |
| **Automations** | Welcome menu, ordering inside the chat, order tracking, keyword replies, cart reminders, review requests, STOP |
| **Reports** | Sales, answer times, what Meta charges |
| **Notifications** | On your phone and computer, also while the app is closed |

![The app and the shop on a phone](docs/images/phone.webp)

| Your shop on the web | A call that is being recorded | A reply suggested by the AI |
|---|---|---|
| ![The first page of the sample shop](docs/images/shop.webp) | ![The call at the top of the page, with the sign that it is recorded](docs/images/call.webp) | ![The suggestion above the text field, with the buttons Send, Edit and Another](docs/images/ai.webp) |

All names and orders are made up. The suggestion comes from the stand-in that the tests use, not from Claude.

## Read more

- [GO-LIVE.md](docs/GO-LIVE.md): put it online, connect WhatsApp later, backups, and what to do when something fails
- [REPORT.md](docs/REPORT.md): what was tested, which bugs were fixed, and what could be improved next
- [RESEARCH.md](docs/RESEARCH.md): messaging platforms, everything the WhatsApp API can do, rules and prices
- [PLAN.md](docs/PLAN.md): how the app is built and why

## For developers

| Command | What it does |
|---|---|
| `npm run dev` | Rebuilds the pages and restarts the server whenever a file changes |
| `npm test` | Runs the automatic tests |
| `npm run check` | Checks the types, then runs the tests |
| `docker build -t chatshop .` | Makes a container |

`core/` has the business logic, without anything that belongs to one kind of server. `server/` has the web server, the
database file, encryption and backups. `web/` has the pages for the team, the shop and the practice phone. Settings for
the server are explained in [.env.example](.env.example).

WhatsApp is a trademark of Meta. This app is not made or approved by Meta.
