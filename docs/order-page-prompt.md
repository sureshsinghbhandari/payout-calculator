# Prompt: build the order page in another app

Paste everything below the line into Claude Code (or any coding assistant) in the other app's
repo. It describes the order page's screens and behaviour as built here. How orders reach a
broker is left out on purpose: the page is connected to whatever the other app already uses.

Fill in the angle brackets first:

| Placeholder | Meaning | Example |
| --- | --- | --- |
| `<PAGE_ROUTE>` | Where the page lives | `/admin/orders` |
| `<WHO_MAY_OPEN_IT>` | Who may open it and trade | signed-in admins only |
| `<DEFAULT_SYMBOLS>` | Symbols in the list on first visit | SPX, SPY, QQQ, NDX, RUT |
| `<TIME_ZONE>` | Time zone for clock times and "today" | America/New_York |

---

## Task

Build an **order page** at `<PAGE_ROUTE>` where a person can place, watch, edit, cancel and close
stock and option orders. Access: `<WHO_MAY_OPEN_IT>`, checked on the server for the page and for
every request it makes.

First read this repo's conventions (AGENTS.md / CLAUDE.md / README) and match its code style,
components and colours. The class names below are Tailwind CSS; if this repo uses something else,
keep the same look with its own tools.

**Connecting it.** Use this app's existing broker connection, from the server only. If there is
none yet, put one small module behind the list in section 2 and back it with made-up data, so the
whole page can be built and tried without sending a real order. Ask me before sending any real one.

Three rules shape everything else:

1. **Nothing is sent without a confirmation.** Every place, edit, cancel and close opens a dialog
   that spells the action out in one sentence, then needs one more click. No bulk actions, nothing
   automatic.
2. **The page only changes what it opened.** The account may also be used by other tools or
   people. Edit, Cancel and Close are offered only for this page's own orders and positions, and
   the server refuses them for any other.
3. **Unknown is never shown as empty.** A failed read keeps the last good data, marked stale. It
   is never shown as "no positions" or "no orders", and never acted on.

## 1. Page layout

Top to bottom, with a `space-y-4` gap:

```
+--------------------------------------------------------------+
| Trading orders                        Option buying power    |
|                                       $25,000.00             |
|                                       Updated 3:04:17 PM     |
+--------------------------------------------------------------+
| Symbol [SPX v][x]  Add [____][Add]  View (Options)(Stocks)   |
| Expiration [2026-12-11 (0d) v]  (Calls)(Puts)  Spot 6003.12  |
+------------------------------+-------------------------------+
| Option chain                 | Ticket                        |
| (fills the ticket's height,  | (Single option)(Credit spread)|
|  scrolls inside)             |                               |
+------------------------------+-------------------------------+
| Today's orders (full width)                                  |
+--------------------------------------------------------------+
| Open positions (full width)                                  |
+--------------------------------------------------------------+
| Pending orders (full width)                                  |
+--------------------------------------------------------------+
```

- The chain and ticket sit side by side from the `lg` breakpoint (`grid gap-4 lg:grid-cols-2`) and
  stack below it. Nothing else goes under the ticket, or a gap opens under the chain.
- The Stocks view has the same shape: a quote card on the left, the stock ticket on the right.

**Market bar**

- Symbol list with a remove button (the last symbol cannot be removed), and a small form to add
  one: upper-cased, must match `^[A-Z][A-Z0-9./-]{0,9}$`, at most 30 symbols. Adding selects it.
- View toggle: Options or Stocks. The expiration, Calls / Puts and Spot parts show only in Options.
- Expirations read `2026-12-11 (0d)`, with the days left. The first one is the default. Changing
  the symbol resets it.
- Remember view, symbol list, symbol, expiration, calls / puts and ticket type in `localStorage`.
  Validate what is read back, and keep working when storage is blocked.

**Shared look**

| Part | Classes |
| --- | --- |
| Card | `rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5` |
| Small label | `block text-xs font-semibold uppercase tracking-wide text-slate-500` |
| Input | `w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm` plus a blue focus ring |
| Small button | `rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50` |
| Primary button | `rounded-lg bg-blue-900 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-950` |
| Final send button | the same, in `bg-red-700 hover:bg-red-800` |
| Toggle pill | `rounded-full border px-3 py-1 text-xs font-semibold`; on: `border-blue-900 bg-blue-900 text-white`, off: white with a slate border |

- Numbers use `tabular-nums`. A missing number is `—`, never 0.
- Profit is `text-emerald-700` with a `+`, loss is `text-red-700`, zero or unknown is slate.
- Toggles are buttons with `aria-pressed`, every input has a label, errors use `role="alert"`.
- Tables scroll sideways inside their card on a phone; the page itself never does.

## 2. What the page needs

**Data** (server side; amounts are numbers, missing values are `null`):

| Read | Fields |
| --- | --- |
| Expirations for a symbol | list of dates |
| Option chain for a symbol and date | contract id, root, strike, call / put, bid, ask, last, delta |
| Quotes for symbols | last, bid, ask, change, change %, open, high, low, previous close, volume, description |
| Balances | option buying power |
| Positions | contract or symbol, signed quantity (negative = short), signed cost basis |
| Today's orders | id, status, kind, contract or symbol, side, quantity, type, price, stop, duration, average fill price, filled quantity, created time, rejection reason, our tag, and the same for each leg |

**Actions:** check an order without placing it (cost and fees, if available), place, change price
or stop and duration, cancel.

**Refreshing**

| What | Every |
| --- | --- |
| Expirations | 5 minutes |
| Option chain, or stock quote | 5 seconds |
| Positions and orders | 10 seconds |
| Balances | 30 seconds (with every third positions read) |

- Poll only while the browser tab is visible, and catch up when it is shown again.
- One request at a time per kind. After a failure, double the wait, up to 60 seconds, and respect
  any "try again after" time.
- Changing the symbol or expiration starts with no data, so old prices never show under a new name.
- After any action, refresh positions and orders at once.

## 3. Option chain

One side at a time (calls or puts), sorted by strike. Columns: **Strike, Bid, Ask, Last, Delta**
(prices 2 decimals, delta 2 decimals). Sticky header row.

**Row background shows only where the strike is:**

| Strike | Background | Hover |
| --- | --- | --- |
| ATM: the one strike nearest spot | `bg-green-100`, with `border-y-2 border-green-500` and a small "≈ spot" | `bg-green-200` |
| OTM: call above spot, put below spot | `bg-red-50/70` | `bg-red-100/70` |
| ITM: the rest | white | `bg-slate-50` |

**Picked rows use a bar, not a background**, so they never hide the ATM green. The strike cell
always has `border-l-4`, transparent unless picked:

| Row | Bar | Label beside the strike |
| --- | --- | --- |
| Picked contract (single option) | `border-l-blue-500` | PICKED |
| Spread's short leg | `border-l-red-500` | SHORT |
| Spread's long leg | `border-l-emerald-500` | LONG |

- A key stays at the bottom of the list: ATM, OTM, ITM with colour swatches.
- Scroll the ATM row to the middle once per expiration and side, not on every refresh.
- Height: `max-h-[28rem]` when stacked. Side by side, the card is `flex flex-col` and the list is
  `lg:max-h-none lg:min-h-[28rem] lg:grow lg:basis-0`, so it matches the ticket's height.
- The whole row is clickable. A button inside the strike cell makes it reachable by keyboard.
- If one date lists two roots (such as SPX and SPXW), show a toggle and prefer the weekly one.
- Below the list: "Click a row to select that contract", or "make it the short strike" for a spread.

## 4. Tickets

**Mid price**, used everywhere: `(bid + ask) / 2` when ask is above 0 (a bid of 0 is fine),
otherwise last if above 0, otherwise no price.

Under each ticket, list in plain words everything that stops it from being sent, and disable the
button until the list is empty. The server runs the same checks again.

### Single option (buy to open)

- Shows the contract as `SPXW 2026-12-11 6100 C`, with bid, ask, mid and last.
- Limit or Market. Quantity with − and +, starting at 1.
- The limit price starts at the mid when a strike is clicked. It has −0.05 and +0.05 buttons and
  **Fetch price**, which refreshes the chain and sets the new mid. Later refreshes must not
  overwrite what the person typed.
- Take-profit and stop-loss box: **TP %, TP price, SL %, SL price**, starting at 50% each. An exact
  price wins over the percent. It also shows entry cost, profit at TP, loss at SL and reward : risk.
- Three buttons:
  - **Buy**: a plain order.
  - **OTO (+ take-profit)**: when the buy fills, a limit sell at the take-profit is placed.
  - **OTOCO (+ TP and stop)**: the same plus a stop; when one exit fills, the other is cancelled.

### Credit spread

- Put credit spread or Call credit spread. This also switches the chain's side.
- Clicking a row sets the short strike. The default is the nearest strike at or above spot for
  calls, at or below spot for puts.
- **Width** (default 5) picks the long strike: that far away if listed, else the next one beyond,
  else the farthest there is. Quick buttons: 1, 2, 5 and 10 times the strike spacing.
- Two boxes show the legs: Short (sell) in light red, Long (buy) in light green.
- Three credits: **Natural** (short bid − long ask), **Mid** (mid − mid), **Far** (short ask − long bid).
- Limit credit starts at the mid and resets when the short strike or width changes. It also has a
  Fetch price button.
- Shows max profit, max loss, break-even and return on risk. For a market order, say these use the
  mid credit.
- One button: **Sell credit spread**. Both legs go as one order.

### Stock

- Quote card: name, last price in large text, change and change %, bid, ask, open, high, low,
  previous close, volume.
- Ticket: Buy or Sell, Limit or Market, shares (start at 10), limit price (starts at last).
- The same TP / SL box starting at 5% each, and the same three kinds of button. OTO and OTOCO
  always buy first, so they are off while Sell is chosen.

### Formulas

Multiplier is 100 for options, 1 for stock. Round to cents.

```
TP price       = entry × (1 + TP% / 100)
SL price       = entry × (1 − SL% / 100), never below 0.01
cost           = entry × multiplier × quantity
profit at TP   = (TP − entry) × multiplier × quantity
loss at SL     = (entry − SL) × multiplier × quantity
reward : risk  = profit at TP / loss at SL

width          = |long strike − short strike|
max profit     = credit × 100 × quantity
max loss       = (width − credit) × 100 × quantity
break-even     = short strike + credit (calls), short strike − credit (puts)
return on risk = credit / (width − credit)
```

### Checks

- Quantity is a whole number above 0, at most 500 contracts or 100,000 shares.
- A limit price is above 0 with at most 2 decimals (4 for a stock under 1.00).
- Take-profit is above entry. Stop-loss is below entry and at least 0.01.
- Spread: both legs share root, date and side; the long strike is further out of the money; the
  credit is above 0 and below the width.
- A short stock position is not closed from this page.

## 5. Confirming an order

A modal (native `<dialog>`, about 38rem wide). Escape closes it unless a request is running.

1. It opens with "Checking the order…": a check that places nothing, and a fresh read of positions.
2. It then shows the order in one sentence, for example:
   - "Send a LIMIT order: buy 2 x SPXW 2026-12-11 6100 C at $3.40 (TP $5.10, SL $1.70)?"
   - "Send a LIMIT order: sell 1 x SPXW 2026-12-11 6050/6045 put credit spread (sell 6050, buy 6045) for a $0.90 credit?"
   - "Send a MARKET order: sell to close 1 x SPXW 2026-12-11 6100 C (close)?"
3. Below it: cost, commission, fees and margin, whichever are known. If the check says the order
   would be refused, show why and keep the send button off.
4. If the account already holds a contract in this order, say so: how many, how many this page
   opened, and whether the order would reduce, close or flip it. If it would cut into a position
   **this page did not open**, show a red warning and require ticking "I understand. Send it anyway."
5. Buttons: **Cancel** and a red **Send order**, which is off while sending so it cannot be clicked twice.
6. Afterwards show the result, keep any refusal text as given, and leave only **Close**. Never
   offer to send the same order again from a failed dialog.

## 6. Today's orders

Full-width card. Toggle: **This page's (n)** (default) or **All (n)**. Newest first, about 24rem
tall, scrolling inside with a sticky header.

Columns: **Time, Contract, Side, Qty, Status, P/L, actions, Owner, Order id, Tag, Error.**

- Status colours: filled green, rejected or refused red, working amber, unknown or sending bold
  amber, others grey. The fill price follows it (`filled @ 3.40`; for a spread, `@ 0.90 credit`).
- Owner badge: "This page" (blue) or "Other / automated" (grey).
- Actions, on this page's own orders only: **Cancel** while it is working, and **Close n** while a
  filled single-leg order still has an open part. Spreads have no Close here; say their legs are
  closed from Open positions.
- Attempts that never became an order (refused, not placed, or unknown) are listed first on a light
  amber row with the sentence and the error.
- Above the table: "This page's P/L today: **+$100.00** (realised +$60.00, open +$40.00). Open
  contracts are valued at the mid price."

**P/L per order**, for this page's orders only:

- Each opening fill is a lot. A closing fill uses up the oldest open lots of the same contract.
- `realised = (close price − open price) × quantity × multiplier`, with the sign reversed for a
  short. It counts on the order that **opened** the position.
- `open = (mid price now − open price) × open quantity × multiplier`, the same way.
- The cell shows the total, then "1 open · realised +$60.00", or "closed".
- A closing order shows "Counted on order 123" instead of its own P/L.
- Nothing filled: `—`. No current price: the realised part followed by `+ ?`.
- Add `*` with a tooltip when part cannot be worked out: a fill with no price, a close of something
  opened before today, or a position that expired or was closed outside this page.

## 7. Open positions and pending orders

**Open positions.** Columns: Contract, Qty, Cost basis, Mark, P/L, Owner, action. This page's own
rows come first. The header shows total unrealised P/L and this page's part of it.

- `P/L = last price × signed quantity × multiplier − signed cost basis`
- Owner can also be "Partly this page (2 of 5)". The button is then **Close mine (2)**, else
  **Close**. Closing is always at market and goes through the same confirmation.

**Pending orders.** Columns: Time, Contract, Side, Qty, Type, Price / stop, Duration, Status, Owner,
actions (**Edit**, **Cancel**).

- **Edit** works only for a single-leg limit or stop order: new price (or stop) and Day or GTC,
  never the quantity. Others say "Cancel and place again to change". It shows the change as
  "order 123: limit price $3.40 → $3.20, DAY?" and refuses one that changes nothing.
- **Cancel** names the order and says when it takes all legs with it. The other button is "Keep it".
- A cancel can arrive after a fill, so read the order again and report what really happened:
  "Canceled.", "It filled before the cancel arrived: the position is open.", or "Partly filled: the
  rest is still working."

**Empty and error texts**

- Not loaded: "Not read yet."
- Really empty: "No orders from this page today.", "No working orders.", "The account has no open positions."
- Failed with old data: the error plus "Showing the last good read (stale)."
- Failed with none: the error plus "Nothing is shown until it can be read: this is not the same as 'none'."

## 8. What the server must guarantee

- **Order log.** Save a record before anything is sent: time, who, the sentence, the contracts, a
  unique tag and the status. If it cannot be saved, send nothing.
- **Ownership.** An order is this page's only if its tag is in the log. For positions, keep a signed
  quantity per contract from this page's own fills, each fill counted once, and cut it down to what
  the account really holds. If the log cannot be read, treat every row as someone else's.
- **Fresh read.** Read positions again just before sending. If that fails, send nothing.
- **No double orders.** If the reply is lost, look the order up by its tag and never resend. If it is
  still unclear, show it as "unknown" and say not to send it again until it is resolved.
- **Same rules again.** Repeat every check on the server, and refuse changes to orders this page did
  not place even if the browser asks.
- Keep keys and account numbers out of the browser, URLs, logs and error texts.

## 9. How to check it

Keep the calculations in pure functions and test them with these:

| Input | Result |
| --- | --- |
| bid 3.30, ask 3.50 | mid 3.40 |
| bid 0, ask 0.10 | mid 0.05 |
| option entry 3.40, TP 50%, SL 50%, quantity 2 | TP 5.10, SL 1.70, cost 680, profit 340, loss 340, 1 : 1 |
| stock entry 200, TP 5%, SL 5%, 10 shares | TP 210, SL 190, cost 2,000, profit 100, loss 100 |
| short leg 4.00 / 4.20, long leg 3.10 / 3.30 (bid / ask) | natural 0.70, mid 0.90, far 1.10 |
| put spread 6050 / 6045, credit 0.90, quantity 1 | max profit 90, max loss 410, break-even 6049.10, return on risk 22.0% |
| strikes 6000, 6005, 6010, 6025, 6050, spot 6003 | default short: call 6005, put 6000 |
| same strikes, short call 6005, width 10 | long 6025 (6015 is not listed) |
| buy 2 at 3.40, sell 1 at 4.00, mid now 3.80 | realised +60, open +40, 1 still open |
| spread sold at 4.10 and bought at 3.20, mids now 3.00 and 2.30 | open +20, 1 still open |

Then try the page with made-up data: place each ticket type; let one order fill, one get refused and
one lose its reply; edit, cancel and close; fail a positions read and check the old rows stay, marked
stale; open it at phone width.

Build in this order, stopping after each for me to look: (1) layout, chain and tickets, (2) the
confirmation and placing, (3) the three tables with P/L, (4) edit, cancel and close.
