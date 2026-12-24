# Report: what was tested, what was fixed, and what to improve next

24 December 2026

- **The app is finished, and it works without WhatsApp.** You can connect WhatsApp on any later day. Of what the
  WhatsApp API offers, the main things missing are forms, paying inside WhatsApp, and groups
  ([the full list](RESEARCH.md#2-what-the-whatsapp-api-can-and-cannot-do)).
- **All of the code was checked, and more than 200 problems were fixed.** No bug is known that is still open.
- **Not tried yet with real accounts:** WhatsApp, Razorpay, Stripe and Claude. Send one small test through each before
  you rely on it.

## What was tested

All of this was done with the final version.

| What | How | Result |
|---|---|---|
| Rules and sums | 201 automatic tests: orders, prices, stock, messages, permissions, calls, AI, sign-in. Run with Node.js 22, 24 and 26 | All pass |
| Every page | A real browser clicks through the app as owner, shopper and customer, on computer and phone screens, light and dark | 946 checks, all right |
| Calls and recording | Two browsers that talk to each other. The sound was measured on both sides and inside the recording | Both voices arrive |
| Screen readers and contrast | An automatic check of every page and window | Nothing found |
| Bad connection | The answer gets lost while ordering, writing or sending a broadcast | Nothing happens twice |
| Restart in the middle | The app stops while a broadcast is going out | It finishes what has begun and goes on later |
| Nonsense and false requests | 165,000 senseless requests to all 142 addresses of the server, and messages with a false signature | No error, no crash, database intact |
| A large shop | 20,000 customers, 20,000 orders, 200,000 messages | Pages answer in about 0.1 seconds, reports in under 0.3 |
| Installing | A fresh download, started with the steps in the README, and a container behind https | Works |
| Backup | Downloaded and put back into an empty app | Everything is there |

## What could not be tested here

| What | Why | What to do |
|---|---|---|
| WhatsApp: messages, templates, calls | No account yet, and Meta's servers cannot be reached from where this was built | Connect it, write to your number, answer, call it |
| Razorpay and Stripe | No keys yet | Pay for a cheap product yourself, then refund it |
| AI answers from the real Claude | No key yet. The tests use a stand-in that checks what is sent | Ask it ten typical questions under **Try it** |
| Notifications through Google and Apple | They only work over https on a real device | Press the test button on each device |
| Safari, Firefox and real phones | Only Chrome was available, with phone screen sizes | Go through one order on your own phone |
| Render and Railway | No account | Follow [GO-LIVE.md](GO-LIVE.md) |

## The most serious problems that were fixed

**Money and orders**

- When the connection dropped at the wrong moment, an order was placed twice, and a whole broadcast could go out twice.
- `12,50` was read as 1250. In some currencies the payment company would have been asked for a wrong amount.
- A price that changed during a checkout was charged without the customer seeing it.
- Saving a product brought back stock that had been sold in the meantime, and unpaid orders held stock for ever.
- One sold-out product, or a code that had expired, blocked the whole order in a chat.
- Practice orders reduced real stock, and real orders could be "paid" with test keys.

**Messages**

- Ready-made replies promised customers a delivery time and a return policy that you never agreed to.
- An answer that failed to go out counted as an answer, so nobody saw that the customer was still waiting. And a question
  that came right after your answer landed above it, as if it had been answered.
- Broadcasts kept their speed after WhatsApp asked to slow down.
- What a customer deleted stayed in the database, and the AI still answered it.
- Files used while practising would have failed for real customers.

**Safety**

- Strangers could make the server load files of 101 MB before it refused them.
- The codes that confirm a shopper's number had no overall limit, and each one costs you money.
- On a hosting service many visitors counted as one, so the limits against guessing passwords could have locked
  everyone out.
- A colleague who was removed from the team still got live updates in a window that was open.

**Reliability**

- One unexpected error in the background could stop the whole app.
- One very long chat froze the reports, and with them the app, for everyone.
- After putting back a backup on another computer, the app did not start. The backup also left out photos and recordings.

**Everyday use**

- Pages said "Loading" for ever when something failed. Typed text, notes and voice messages could get lost.
- On phones the menu of a message closed as soon as the finger lifted, and several pages were cut off.

The history of the project describes all of them.

## What could be improved next

The order is a recommendation. Size says how much work it is compared with the others.

### Before real customers use it

| What | Why | Size |
|---|---|---|
| One real test of each service (table above) | It is the only part that nobody has seen working with real accounts | Small |
| Move into a private project on GitHub | Today the app sits inside a public course project, where anyone can read the code. On its own it stays private, the hosting service can install each new version, and the tests can run with every change | Small |
| Your texts and the law | Read the privacy and returns pages once. If you record calls, check what the law asks for where you and your customers are | Small |
| Automatic backups, and a button to put one back | Today you download a backup by hand. All your data is in one place, so a forgotten backup is the largest risk | Medium |
| Two-step sign-in | Email and password open every customer chat | Medium |

### The biggest gains for the shop

| What | Today | Size |
|---|---|---|
| Stock and price for each size and colour | One price and one stock for the whole product, so "blue is sold out" cannot be said | Medium |
| Invoices with GST or VAT | One tax percentage is added at checkout. There is no invoice document | Medium |
| E-mail | Without WhatsApp, customers get no confirmation by themselves, and a forgotten password needs the setup code | Medium |
| Products from a spreadsheet | Customers can be imported, products are typed in one by one | Small |
| Refunds with one click | You refund at Razorpay or Stripe, then mark it in the app | Small |
| Delivery prices by area, and couriers | One delivery price, or free from an amount you choose. Tracking numbers are typed in | Medium |

### To sell more on WhatsApp

| What | What it brings | Size |
|---|---|---|
| Other languages for the shop and the ready-made texts | They are in English. Only the AI answers in the customer's language | Medium |
| An AI that also does things | Cancel an order or change an address after the customer says yes. Today it answers and shows products | Medium |
| Calls as text | The AI and your team could look up what was said. Today there is only the sound | Medium |
| WhatsApp forms | Bookings, sizes or feedback in a form inside the chat | Medium |
| Paying inside WhatsApp | Meta offers it in India and Brazil | Medium |
| Sales reported to Meta ads | Your ads find more people who buy. The app already knows which ad a chat came from | Small |
| Meta's own delivery for offers | Meta favours the people who are likely to read them. Outside Europe you can set a highest price per message | Small |
| Instagram and Messenger in the same inbox | One place for all messages | Large |

### For a bigger team or shop

| What | Today | Size |
|---|---|---|
| Finer rights, and a record of who changed what | Owner and team member only | Medium |
| Notifications by person and kind, with quiet hours | On or off for each device | Small |
| Old chats deleted by themselves | Only recordings are, after a number of days that you choose | Small |
| Browser tests in the project | They exist outside of it, so other developers do not have them | Medium |
| More than one server | One is enough for the large shop above. Beyond that, the database has to change | Large |

Two things are left out on purpose. Meta does not offer video calls to businesses yet. Group chats need an Official
Business Account and hold 8 people at most, so they would bring a shop little.
