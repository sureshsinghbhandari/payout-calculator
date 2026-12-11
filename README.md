# Investment Payout Calculator

A public web calculator that shows the payout schedule for a fixed-term investment.
Visitors pick an investment amount from a list, a planned investment date, a term, a
payout term and a payout type. They get a payout-by-payout table with totals,
comparisons with other scenarios, an Excel download, and can send an inquiry.

Behind it is an admin area with named users and roles (Master Admin, Sales Admin) for
managing inquiries, investors and the earnings rates, and an investor portal where
investors sign in to see their investments.

| Who | Address |
| --- | --- |
| Visitors: calculator and inquiries | https://payout-calculator-steel.vercel.app/inquiries |
| Investors: sign in | https://payout-calculator-steel.vercel.app/portal |
| Staff: admin | https://payout-calculator-steel.vercel.app/admin |

The site root (`/`) intentionally shows a friendly "page not found" (404). The old
`/investor` address redirects to `/portal`.

Earnings rates are never shown to visitors or investors.

## Tech stack

- Next.js (App Router, Cache Components) with TypeScript
- Tailwind CSS
- Server Actions for the calculation and the admin page
- Vercel Blob (private store) for the earnings rates
- ExcelJS for the Excel download, loaded only when the button is clicked
- Vitest for tests
- Vercel for hosting

## Project layout

| Path | Purpose |
| --- | --- |
| `src/lib/config.ts` | Defaults: starting rates, amounts, terms, form defaults, business-day offset |
| `src/lib/payout.ts` | Calculation engine, investment-date and rate validation |
| `src/lib/dates.ts` | Date helpers and business days (Monday to Friday, holidays excluded) |
| `src/lib/holidays.ts` | US federal holidays, any year, with weekend-observed shifting |
| `src/lib/scenarios.ts` | Comparison scenarios, and removing rates from results |
| `src/lib/rates.ts` | Rate table validation and the stored rates format |
| `src/lib/quote.ts` | Server-side validation of calculation requests |
| `src/lib/excel.ts` | Excel workbook export |
| `src/lib/disclaimer.ts` | Disclaimer text |
| `src/lib/agreement-template.ts` | Wording and company details of the documents investors sign |
| `src/lib/signing.ts` | Signing items, statuses and rules (pure) |
| `src/lib/server/agreement-pdf.ts` | Draws a signing document as a PDF |
| `src/lib/server/rates-store.ts` | Reads and saves rates in Vercel Blob (server only) |
| `src/lib/server/session.ts`, `admin-auth.ts` | Admin password check and session cookie (server only) |
| `src/app/actions.ts` | Public Server Action that calculates a quote |
| `src/app/admin/` | Admin page and its Server Actions |
| `src/components/` | Calculator form, results, comparisons, admin forms |
| `src/lib/*.test.ts` | Automated tests |

## How it works

- **Labels:** Investment amount (a list), Planned investment date, Term locked (1 or 2 years),
  Payout term (Quarterly, Half-Yearly or Yearly) and Payout type.
- **Defaults:** $100,000, 2 years, Yearly payouts, Earnings Only, invested today. Reset
  returns to these.
- **Planned investment date:** earnings start on the next business day after the
  planned investment date. Business days are Monday to Friday, and skip the 11 US federal
  holidays (`src/lib/holidays.ts`), with the standard rule that a holiday landing on a
  Saturday is observed the preceding Friday and one landing on a Sunday is observed the
  following Monday. Payouts then fall every 3, 6 or 12 months, counted from the earnings
  start date, and are not moved if they land on a weekend or a holiday.
- **Rates:** each payout term has its own annual rate. The browser never receives
  the rates. When a visitor clicks Calculate Payout, the server reads the current rates,
  calculates the schedule and the comparison scenarios, and sends back only the results.
- **Scenario comparisons:** the results page and the Excel file compare the selection
  with longer payout terms (same payout type, each at its own rate) and with the other
  payout type (same frequency and rate). Quarterly compares Half-Yearly and Yearly;
  Half-Yearly compares Yearly; Yearly has no longer period.
- **Excel workbook sheets:** `Your Selection`, one `<Frequency> Payout` sheet per longer
  payout term, one sheet for the other payout type, and `Comparison`.

## Calculation rules

- Simple earnings only. Earnings are never compounded.
- Periods per year: Quarterly 4, Half-Yearly 2, Yearly 1.
- Total payouts = term in years x payouts per year.
- **Earnings Only:** every payout is one period of earnings on the original principal.
  The final payout adds the full principal. Total earnings = principal x rate x years.
- **Earnings and Principal:** principal is returned in equal installments. Each payout's
  earnings = outstanding principal before that payout x rate / periods per year.
- Money is calculated in whole cents with integer math. Values are rounded half-up to
  the cent, and the final payout absorbs any rounding difference, so totals reconcile and
  the remaining principal ends at exactly $0.00.

## Times

Every time the app shows is **US Eastern Time**: EST in winter, EDT in summer, with the
label switching by itself (`src/lib/time.ts`). Stored timestamps stay in UTC. "Today"
(follow-ups, Due payouts, the payout calendar, the dashboard weeks) and the day an
inquiry was received (the received-date filter) also use Eastern Time. The Excel exports
of inquiries and of the audit log, and the audit export's date range, stay in UTC, and
their column headings say so. The audit log is stored in one file per UTC month.

## Admin users and roles

Admins sign in at `/admin` with a **username and password**.

| Role | Can do |
| --- | --- |
| **Master Admin** | Everything: inquiries (view, add notes, email the customer, mark contacted, delete and restore, convert to investor), Deleted inquiries, Investors, Earnings rates, Employees, Email settings. |
| **Sales Admin** | Inquiries only: view them, add notes, email the customer, and mark them contacted or new. They do not see earnings rates. |

Starting users (created automatically the first time the admin area is used):

| Name | Username | Role |
| --- | --- | --- |
| Ashwin Patel | `apatel` | Master Admin |
| Suresh Bhandari | `sbhandari` | Sales Admin |

### Passwords

Nobody's password is stored in the code or the README. People set their own:

- **First Master Admin (apatel):** the first time, sign in as `apatel` with the
  `ADMIN_PASSWORD` value from Vercel. You are asked to choose your own password straight
  away; after that, `ADMIN_PASSWORD` no longer works for sign-in.
- **Everyone else:** a Master Admin opens **Settings (gear) > Employees** and either
  - selects **Set temporary password** and types one (at least 12 characters). The
    person must choose their own password the first time they sign in, or
  - selects **Create setup link** and sends the one-time link (valid for 72 hours) to
    the person, who opens it and chooses a password.
- Anyone can change their own password under **Settings > My account**.
- Passwords are at least 12 characters and stored only as scrypt hashes. Changing a
  password signs out that person's other sessions.

### Two-step sign-in

Admins (**My account**) and investors (Investor portal > **Sign-in security**) can add a
code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password
and similar) as a second step after their password. It is currently **optional for every
role, including Master Admins** (`needsTwoStepSetup` in `src/lib/server/auth.ts` is the
one place that decides this, so making it required again later is a one-line change).
Setting it up shows a QR code and 10 one-time recovery codes; save them, because they are
shown only once. Lost your phone? Sign in with a recovery code, or ask a Master Admin to
reset two-step sign-in (Settings > Employees, or the investor's page). Password resets
never skip the second step for anyone who has it turned on.

### Managing users (Master Admin)

**Settings > Employees** (`/admin/settings/users`): add employees (name, username, role),
change roles, disable or enable users, set temporary passwords and create setup links.
There must always be at least one active Master Admin.

## Investors

1. When an inquiry is **Contacted**, a Master Admin selects **Convert to investor**.
2. The form is pre-filled from the inquiry (name, email, phone and the plan) and can be
   adjusted. The earnings rate for the chosen payout term is fixed at that moment.
3. The investor is created with a username, and the inquiry is marked **Converted**.
4. On the investor's page (**Settings > Investors**), the Master Admin gives the investor
   a **temporary password** (the investor must change it at first sign-in) or a
   **setup link**. The Master Admin can reset an investor's password the same way at any
   time, edit contact details and username, and disable or enable their login.

### Investor portal

Investors sign in at `/portal` (the calculator page also has an **Investor login** button) with their username and password and see each
investment: amount, planned investment date, earnings start date, term locked, payout
term and type, totals, the next payout, and the full payout schedule with each payout
marked Paid or Upcoming by its scheduled date. The earnings rate is not shown.

## Amounts and terms (Master Admin)

**Settings > Amounts and terms** sets the investment amounts (whole dollars, up to
$10,000,000, at most 30), the terms (1 to 30 years) and the payout terms on offer, plus the
calculator's default amount, term and payout term. Until it is first saved, the values in
`src/lib/config.ts` are used. Changes apply straight away to the calculator, quotes,
inquiries, the convert and add-investment forms and the comparisons; existing investments
and inquiries keep their original values. The last 20 saves are kept, and every save is in
the audit log. Rates stay one per payout term, whatever the length of the term.

## Managing earnings rates (Master Admin)

1. Sign in at `/admin`, open **Settings (gear) > Earnings rates**
   (`/admin/settings/rates`).
2. The rates are shown locked. Select **Unlock to edit** and enter **your own password**.
3. Change the Quarterly, Half-Yearly and Yearly rates (0% to 100%, up to 4 decimal
   places) and select **Save rates**. Saving locks the rates again; editing also locks by
   itself after 10 minutes, or when you select **Lock**.
4. New calculations use the saved rates immediately. Existing investors keep the rate
   fixed when they were converted. The page keeps a history of the last 20 saves.

Until the first save, the starting rates in `src/lib/config.ts`
(`DEFAULT_RATE_BY_FREQUENCY`: Quarterly 8%, Half-Yearly 9%, Yearly 10%) are used.

## Inquiries

- After calculating, visitors can select **Send inquiry**. The form shows their plan and
  asks for name, email, phone and an optional message. **Email and phone are each optional on
  their own, but at least one is required.**
- **How did you find us?** is required. All six options show (Search or our website, Social
  media, Webinar or seminar, Friend or family referral, Advertisement, Other), but only
  **Webinar or seminar** and **Friend or family referral** can currently be chosen; the
  rest are greyed out until those channels are tracked
  (`SELECTABLE_HOW_FOUND` in `src/lib/inquiry.ts`).
  - **Webinar or seminar** also asks which one (required).
  - **Friend or family referral** also asks for the referrer's email or phone number
    (required, either one).
  - This is the visitor's own answer, separate from the `?source=` link tracking under
    [Lead sources](#assign-follow-up-sources-and-export) below; the two can differ.
- Admins see them at `/admin/inquiries` (the admin home page), newest first. Statuses:
  New, Contacted, Converted, Deleted.
- **Search** by name, email, phone number (any part of the digits) or reference, and
  **filter** by status: Open (new and contacted, the default, so converted ones are
  hidden), New, Contacted, Converted or All.
- **Mark as contacted** asks for a note first: the type (call, meeting or note) and what
  was said. The note is required and is saved on the inquiry's activity, next to the status
  change. (Emailing the customer from the inquiry's page also marks it contacted; the email
  is the record there.)
- Delete (Master Admin) is a soft delete: the inquiry keeps its data, gets the status
  "deleted" and moves to **Deleted inquiries** (`/admin/inquiries/deleted`), where it
  can be restored.
- **Meetings booked in a call:** in a note, or in **Mark as contacted**, tick **A meeting was
  scheduled** and pick the date and time in your own time zone. The inquiry then shows the
  meeting with its date and time in Eastern Time (and in the time zone it was entered in, if
  that is different), in green while it
  is still to come and grey afterwards, and the note shows it in the activity. The
  Inquiries list has a **Meeting scheduled** filter. **Cancel meeting** (on the inquiry's
  page) removes it and adds a note about the cancellation. A newly booked meeting replaces
  the earlier one.
- **New inquiry notifications:** a bell in the admin header shows how many new inquiries
  you have not opened yet. Master and Sales Admins each have their own counter, so one
  person opening an inquiry never changes another person's count. Opening an inquiry
  (or **Mark all as read**) lowers your count; deleting an inquiry removes it from
  everyone's. Unread inquiries carry an **Unread** badge on the Inquiries list, and the
  **Unread** filter shows only those.
- Spam protection: a hidden honeypot field, and at most 5 inquiries per client per hour.
- Each inquiry has its own page (**Notes and activity** button) with:
  - **Notes and activity:** Master and Sales Admins add notes, calls and meetings, each
    with who added it and when. Every audit event about the inquiry (received, status
    changes, delete and restore, conversion, emails) appears there too, one row each,
    newest first. Notes stay on their inquiry only; they are not in the audit log. The
    Inquiries list shows each inquiry's latest note.
  - The email conversation. See [Email](#email).

### Assign, follow up, sources and export

- **Assign and follow up:** on an inquiry's page, assign it to a team member and set a
  follow-up date. The Inquiries list shows who has it and highlights follow-ups that are
  overdue or due today; **Assigned to me** and **Follow-ups due** narrow the list.
- **Lead sources:** add `?source=seminar-2026-11` (or `utm_source`) to the calculator link
  and inquiries sent through it are tagged with that source. **Settings > Lead sources**
  (Master Admin) shows inquiries and conversions per source and builds tracking links with
  a QR code to copy or download.
- **Filters and export:** filter inquiries by source and date received, then select
  **Export to Excel** to download what is shown (rates only for Master Admins).
- **Pipeline board:** Inquiries > **Pipeline board** shows New, Contacted and Converted
  columns. Investors can be searched by name, email, phone or username.

## Payouts and investments

- **Record payouts:** on an investor's page, Master Admins mark each scheduled payout as
  paid with the date, amount and a reference (such as a bank transfer id), and can change
  or remove it. Investors see a payout as Paid once it is recorded, Due once its date
  arrives, and Upcoming before that.
- **Payout calendar:** `/admin/payouts` lists due payouts first, then the next 90 days
  (or any range) by week or month with totals.
- **More investments and renewals:** add another investment to an investor, or renew a
  matured one from its maturity date. The current rate is fixed on the new investment.
- **Statements:** investors (in the portal) and admins download an Excel statement per
  investment with the schedule and payments. The investor's copy never shows the rate.
- **Install on phones:** investors can add the Investor Portal to their home screen
  ("Add to Home Screen" on iPhone, "Install app" on Android).

- **Documents:** Master Admins upload PDF, JPEG or PNG files (up to 10 MB) on the
  investor's page; the browser sends them straight to private Blob storage and the app
  checks each file's real type. Investors download their own under **Your documents** in
  the portal. Uploads, deletions, views and downloads are in the audit log. Documents to
  be signed with BoldSign are made and tracked under **Signing**, see the next section.
- **Your details:** at `/portal/details` investors ask for changes to their email, phone or
  bank details. Nothing changes until a Master Admin approves it, on the investor's page or
  under Investors > **Change requests** (`/admin/investors/requests`). Bank details are
  encrypted at rest and shown with only the last 4 digits; each **Show** is audited.
- **Payout emails:** investors with an email address get a reminder before each payout
  (Settings > Email: days before, default 3, 0 = off) and, when a payout is recorded with
  "Email the investor a payment confirmation" ticked, a confirmation. A daily Vercel Cron
  job (`vercel.json`, 13:00 UTC) calls `/api/cron/payout-notices`, which needs
  `CRON_SECRET`; a sent-log makes sure nothing is sent twice. Investors can switch these
  emails off in the portal; they never include the rate. Settings > Email shows the last
  run and has **Run now**.

## Investor documents and BoldSign (Master Admin)

Each investor signs documents with [BoldSign](https://boldsign.com). You do the signing in
BoldSign's website; the app makes the documents, keeps the signed copies with the investor
and shows where each one stands. There is no BoldSign API connection, so nothing is sent
automatically.

**What the app makes.** On an investor's page, the **Signing** section lists:

- **Investment Agreement**, one per investment. Filled in with the investor's name and
  contact details, the amount, investment date, earnings start date, term, maturity date,
  payout frequency and type, and the full payout schedule. The earnings rate is not
  printed (investors never see it); set `showEarningsRate` to `true` in the template to
  print it.
- **Investor Acknowledgment and Consent**, one per investor. Risk, accuracy of
  information, privacy, electronic communications, bank details and tax information, with
  a list of their investments.

The PDF is made fresh from the data on file each time you download it, so download it again
after any change. The investor's address is not stored in the app: the PDF has a blank
Address line for the investor to fill in while signing.

**The four steps** (shown under each document on the investor's page):

1. **Download the PDF.** Select **Download PDF to sign**. The status becomes **Prepared**.
2. **Send it in BoldSign.** In BoldSign, start a new request to send a document for
   signature and upload the PDF.
   - Add the investor as the signer, using the name and email shown in the panel (it has
     Copy buttons). The investor needs an email address on their page first.
   - For an agreement, add yourself as a second signer for the company and put the
     investor first in the signing order.
   - Place the fields on the PDF: for the investor a **Signature** and a **Date signed**
     on the signature block at the end, and a required **Text box** on the blank Address
     line near the top; for the company a **Signature**, a **Date signed** and a **Text
     box** for the signer's name.
   - Send it. Back in the app, pick the date and select **Mark as sent**. This is
     optional and only sets the status to **Sent for signature**.
3. **Download the signed PDF.** When BoldSign shows the document as Completed, download
   the signed PDF. Also download the audit trail (BoldSign calls it the certificate of
   completion), which records who signed, when and from where.
4. **Upload it here.** In the panel, choose the file, say whether it is the signed
   document or the audit trail, and select **Upload signed PDF**. The status becomes
   **Signed on file**. The file is kept in the document vault with type **Signed
   agreement** (the audit trail is a **Certificate**), shown under **Documents** with
   **View** and **Download**, and the investor can download it under **Your documents** in
   the portal. Signed uploads do not email the investor, because BoldSign already sends
   them their copy.

Status rules: **Not started** until the PDF is downloaded, **Prepared** after that,
**Sent for signature** once you mark it sent, **Signed on file** while a signed PDF is
stored. Deleting the signed PDF from Documents takes the status back to Sent or Prepared.

**The wording.** The text of both documents and the company details are in
`src/lib/agreement-template.ts`. Before the first real use, replace the placeholders in
`AGREEMENT_SETTINGS` (company name, address, governing state; the Signing section shows a
yellow note until you do) and have your attorney review the clauses. This is a starting
template, not legal advice. Changes apply to PDFs downloaded afterwards; documents already
signed stay as they were. Names with letters outside Western European alphabets print with
a "?" in the PDF; correct the name in BoldSign before sending.

**Audit log.** Generating a document, marking it sent, uploading a signed file, and viewing
or downloading a stored file are recorded under Investors (`investor.signing_*`,
`investor.signed_document_uploaded`, `investor.document_viewed`).

**Adding the BoldSign API later.** Steps 2 and 3 are the only ones that touch BoldSign
(`SendStep` and `CollectStep` in `src/components/admin/investors/SigningPanel.tsx`). An API
integration would send the generated PDF itself, and a webhook would store the signed PDF
with the same `addDocument` call (type `signed-agreement`, same `signingKey`); the PDF
generation, the vault and the statuses stay as they are.

## Dashboard

`/admin/dashboard`: inquiries per week for the last 8 weeks, counts by status and the
conversion rate. Master Admins also see total invested, the number of investors, payouts
due in the next 30 and 90 days, and sign-in alerts. Sales Admins see inquiry figures only.

## Audit log

Every action is recorded with who did it, what they did, the item it affected and the
time (Eastern Time): admin and investor sign-ins (including failed attempts), password changes,
inquiries received, status changes, deletes and restores, conversions, investor and user
changes, and earnings rate unlocks and changes (with the old and new rates). Master
Admins see it under **Settings > Audit log** (`/admin/settings/audit`), by month and by
category. Emails sent and customer replies are recorded too. Events are
stored as one private file per month in Vercel Blob. Events about an inquiry are also
copied to that inquiry's own log (`inquiry-log/<env>/`), which holds its notes too and
is shown on the inquiry's page. Events from before inquiry logs existed are copied in
the first time an inquiry's page is opened.

- **Export:** on Settings > Audit log, choose a date range and select **Export to Excel**.
- **Sign-in alerts:** the dashboard and audit log flag 5 or more failed sign-ins for one
  username within 15 minutes, and admin sign-ins from a device or network not used in the
  previous 30 days. Only a short coded fingerprint is kept, never the IP address.

## Privacy notice and data requests

**`/privacy`** explains what personal data is collected and why, how long it is kept, that
it is never sold, and how to ask for a copy or deletion. The public inquiry form requires
agreeing to it (a checkbox, recorded with a timestamp on the inquiry). Signed-in investors
can request a copy of their data or ask to delete their account from **Your details** in
the portal, see the status of their request and withdraw a pending one; someone who is not
yet an investor can ask the same way by the email address on the page. A Master Admin
reviews requests at **`/admin/privacy-requests`** (new permission `privacy.manage`) and
marks each one fulfilled or declined, with an optional reason shown to the person who
asked; nothing is exported or deleted automatically; every step is in the audit log.

**Before go-live:** the wording on `/privacy` is a first draft written for this app, not by
a lawyer — have it reviewed, and replace its placeholder contact address with a real one.

## Trading dashboard (Master Admin, optional)

**Settings > Trading dashboard** (`/admin/trading`) is a read-only view of a separate
trading app (`tradiersuinew`) that you run on your own machine, fetched live over its data
API (see that app's `docs/eod-excel.md`). This app only ever reads from it: no order is
placed, nothing there is changed, and nothing of this app's own data (inquiries,
investors, rates) is sent to it.

Pick an **account** (Ashwin, Suresh Live, Lottery; the list is `TRADING_ACCOUNTS` in
`src/lib/trading-accounts.ts`) and a **view**:

- **Overview** — that app's end-of-day KPI tiles and ranked strategy figures, the same
  numbers as its Dashboard and Strategy Stats sheets.
- **Monthly sheet** — the month sheet of its Excel export (`October 2026`, …): Returns,
  Capital Reqd, ROI%, Underlying, Profit / Loss Days, then one row per trading day with a
  column per strategy, TOTAL and CUMULATIVE, shaded by size. Arrows (or the month pills)
  step to the previous / next month; `?month=YYYY-MM` is in the address, so a month can be
  bookmarked.
- **Today Expiring** — one row per position that expires, closes or closed today: all its legs,
  the distance of each short strike from the spot now and at entry (points, %, and the
  OTM+N ladder step), the current P/L (unrealized while open, realized once closed) and a
  payoff icon that opens the at-expiration payoff curve. Refreshes itself every 30 seconds
  while the market is open. The legs, distance-now and distance-at-entry columns are hidden
  until chosen with the settings (gear) icon above the table (kept per browser).
- **Entry Board** — every strategy of the account, one block each: its name, where it stands
  today (Opened, Waiting, Skipped, Off day or Disabled), what it opened and the P/L, with the
  positions it opened below (one position is shown directly; several sit in an expand / collapse tile).
  *Skipped* means it is switched on, today is an entry day, its entry time has passed and
  nothing opened. Filter: All / Opened today / Not opened (`?view=opened&show=opened`).
- **Other Active Positions** — every position that is still open and carries past today (so it
  is not in Today Expiring), one collapsible group per strategy, **collapsed by default**; the
  closed header shows the strategy, its position count and its P/L. "Expand all / Collapse all"
  above the list; the page never opens a group by itself, also not when it refreshes.

All three position views refresh every 30 seconds while the page is visible and the market is
open (the trading app caches them about 10 seconds), show times in the account's market zone
(ET for US, IST for India) and show a dash, never 0, for a figure the trading app could not give.
Only Ashwin, Suresh Live and Lottery can be shown: the trading app's token can read many more
accounts, but `src/lib/server/trading-api.ts` refuses any other one before a request is made and
rejects a reply for a different tab.

**Saved copies.** Only Ashwin, Suresh Live and Lottery are shown and saved
(`TRADING_ACCOUNTS` in `src/lib/trading-accounts.ts`). Every successful read is saved as a
private JSON file in Vercel Blob (`trading/<env>/<account>/overview.json`,
`month-YYYY-MM.json`, `today.json`; `src/lib/server/trading-snapshots.ts`), and a job
refreshes them twice a day on weekdays, at **9:35 AM and 4:01 PM Eastern**
(`/api/cron/trading-snapshots`; `vercel.json` lists both UTC times of each, 13:35 / 14:35 and 20:01 / 21:01,
and the route runs only during the 9 AM or 4 PM hour Eastern, which covers daylight saving). The **Monthly sheet is read from the saved copy** and the trading app is only called when a refresh time has passed since the copy was saved, so a missed or early run heals itself on the next page view. On Vercel's free Hobby plan a cron job runs at some point inside its hour, not at the minute; Pro runs it at the minute.
To fill the copies from the start (all months and today), run `npm run trading:sync` while the trading app is running; it reads from `http://localhost:3000` (or `--url`), takes the token from that app's own `.env`, and saves into the production folder (`--env local` for the local one). Run it again any time. When the trading app, its tunnel or your PC is off, the page shows the saved copy under a
yellow notice with the time it was saved. A month that ended before its copy was saved is
final and is shown without calling the trading app. Today's positions fall back only to a
copy saved the same day. Needs `BLOB_READ_WRITE_TOKEN` and `CRON_SECRET`; on a Vercel plan
that limits cron jobs or their timing, see the Vercel docs (Hobby may run a job any time
within its hour and allows few jobs).

The Monthly sheet and Today views need two additions to that app's data API (a `month`
section and a `today` route). Until they exist the page says so; the exact contract and
a ready-to-paste prompt for Claude Code in that repo are in
[docs/trading-dashboard-api.md](docs/trading-dashboard-api.md).

Needs `TRADING_API_URL` and `TRADING_API_TOKEN` set here (see
[Environment variables](#environment-variables)), and on the other app: its own
`EOD_EXCEL_API_TOKEN` set to the same value, and its ngrok tunnel running. Without both
set here, the page explains what is missing instead of guessing. Because it depends on
your own machine and tunnel being on, the page also shows a plain message (not a crash)
when that app cannot be reached, or when the token is rejected.

## Trading orders (Master Admin, paper and LIVE accounts, optional)

**Settings > Trading orders** (`/admin/trading/orders`) places, watches, edits and cancels
stock and option orders directly with Tradier, on a **paper (practice) account** (Tradier's
sandbox, `https://sandbox.tradier.com`: simulated fills, prices 15 minutes delayed, no real
money) and/or the **real-money account "Suresh Tradier Live"** (`https://api.tradier.com`).
With both set up, the page shows the broker once, **Suresh Tradier**, with a **Live | Paper** switch; each browser tab
starts on paper, and every confirmation names the account (LIVE in red, paper in green). Orders go from this app's server straight
to Tradier: nothing passes through the separate trading app, and no order, token or order
record is sent to it. The browser only talks to this app's own routes
(`src/app/admin/trading/orders/api/*`); the token never reaches the browser.

**Where to put the tokens and account ids.** Secret settings, never committed:

- `TRADIER_PAPER_ACCESS_TOKEN` and `TRADIER_PAPER_ACCOUNT_ID`: the paper account. Tradier's
  API settings page (`https://dash.tradier.com/settings/api`) shows a sandbox token and
  sandbox account number next to the live ones. Optional.
- `TRADIER_ACCESS_TOKEN`: the live account's access token. Use the token the trading app
  already uses. **Do not regenerate it in Tradier's dashboard**: that would break the
  trading app. If a new token is ever needed, update both apps.
- `TRADIER_ACCOUNT_ID`: the account number (shown on the page masked, `…1234`).

Locally, put them in `.env.local`. On Vercel:
`npx vercel env add TRADIER_ACCESS_TOKEN production --sensitive` (and the same for each of
the others), then redeploy. The page also needs the Supabase settings, because it
writes an order log there before every order. Until all of these are set, the page says
what is missing.

What it does:

- **Options**: strike ladder for a symbol / expiration / calls or puts (refreshes every 5 s,
  the strike nearest spot marked), and a ticket: **Single option** (buy to open, limit or
  market; Buy, OTO with a take-profit, OTOCO with a take-profit and a stop; TP / SL default
  to +50% / −50%, as a percent or an exact price) or **Credit spread** (short strike from the
  ladder, width picks the long; natural / mid / far credit, max profit / loss, break-even,
  return on risk).
- **Stocks**: quote card and a Buy / Sell ticket, market or limit, with OTO / OTOCO brackets
  (+5% / −5%).
- **Today's orders** (this page's by default): each of this page's orders shows its
  **P/L** (realised plus open, open contracts at the mid price; a take-profit / stop leg or a
  later Close from this page counts on the order that opened the position), with **Cancel**
  while it is working and **Close** while a single-leg fill is still open. A total for the
  day sits above the table. A close of something opened before today, or a position that
  expired or was closed outside this page, is marked `*` (that part cannot be priced).
- **Open positions** (marks, unrealised P/L, Close at market) and **Pending orders** (Edit
  price / duration of a single-leg limit or stop order; Cancel).

The LIVE account is **shared with the trading app's automated strategies**, so (on both
accounts, the same rules):

- Every order carries a tag starting with `ext-`, and this app keeps its own log of each
  attempt (Supabase document `trading-orders/log.json`, `trading-orders/<env>/log.json`
  outside production; the paper account's in a `paper/` folder beside it;
  `src/lib/server/tradier-order-log.ts`). Rows this page placed are
  marked "This page"; everything else is "Other / automated". **Edit, Cancel and Close
  are only offered for this page's own rows, and the server refuses them for any other.**
  The log is per data set, so an order placed from a local run counts as "other" in
  production (the safe direction).
- Positions are read fresh before every order. If an order touches a contract the account
  already holds, the confirmation says so; if it would reduce or flip a position this page
  did not open, it is refused unless the warning is ticked.
- Nothing acts on its own and there are no bulk actions. Every place, edit and cancel opens
  a confirmation that spells the order out and names the account, with Tradier's dry run (`preview=true`:
  cost, fees, option requirement) before anything is sent.
- An intent record is written before an order is sent. If the reply is lost or rate-limited,
  the order is looked up by its tag before anything else is said; it is never resent blindly.
- A read that fails is shown as "could not read Tradier" with the last good data marked
  stale, never as "no positions". Polling happens only while the tab is visible (chain and
  quotes every 5 s, positions and orders every 10 s, balances every 30 s), one request at a
  time, backing off on Tradier's rate limits (HTTP 429 or a text "Quota Violation").
- Every place, edit and cancel is also written to the Audit log (category "Trading orders").

**First use:** try everything on the paper account first (place, see the P/L, edit, cancel,
close). On the LIVE account, open a ticket of each kind and stop at the confirmation: it
shows Tradier's dry run, which checks the payload and places nothing. Then, with the owner
watching, send one small real order (a 1-contract limit buy priced well below
the market so it rests), check it shows in Pending orders as "This page", edit its price,
then cancel it. Only after that, normal use.

## Visitor analytics

Vercel Web Analytics and Speed Insights (`@vercel/analytics`, `@vercel/speed-insights`)
are wired into every page. They collect no cookies and report nothing until **Web
Analytics** (and, if wanted, **Speed Insights**) is turned on for this project in the
Vercel dashboard — no code change needed to do that.

## Upcoming features

**Settings > Upcoming features** (`/admin/settings/upcoming`, Master Admin) lists planned
work by area with Now / Next / Later priorities, starting with email (Gmail now, Resend
later), a company domain, inquiry acknowledgements and customer replies, and what is
already done. The list lives in `src/lib/roadmap.ts`. The same list, as a table of done,
in-progress and pending features with linked details, is in
[docs/UPCOMING-FEATURES.md](docs/UPCOMING-FEATURES.md); after changing the list, rewrite it
with `npm run docs:features`.

## Email

The app sends and receives inquiry emails through one of two providers, chosen with the
`EMAIL_PROVIDER` setting:

| `EMAIL_PROVIDER` | When | Sends from | Customer replies |
| --- | --- | --- | --- |
| `gmail` | Now (no domain needed) | The Gmail address (`GMAIL_USER`) | Checked in the Gmail inbox when admins open inquiries, or with **Check for replies** |
| `resend` | Later, with a company domain (about $11 a year) | `EMAIL_FROM` on the company domain | Pushed instantly by a Resend webhook |

Switching is only a settings change and a redeploy; inquiry emails already stored stay where
they are.

- **Acknowledgement:** when an inquiry arrives, the visitor gets a thank-you email with
  their reference number and the plan they asked about (no earnings rate). It is sent
  after the response, so the visitor never waits.
- **Staff replies:** on an inquiry's page (`/admin/inquiries/<id>`, the **Emails** button),
  Master and Sales Admins can email the customer. Sending marks a new inquiry as contacted.
- **Customer replies:** every email has a signed Reply-To that names the inquiry:
  `<gmail name>+<inquiry id>.<signature>@gmail.com` with Gmail (Gmail delivers it to the same
  inbox), or `reply+<inquiry id>.<signature>@<EMAIL_REPLY_DOMAIN>` with Resend. A reply is
  matched by that address, or by "Ref XXXXXXXX" in the subject, and shown on the inquiry
  with a **Customer replied** badge on the list.
- **Gmail privacy:** only messages sent to a reply address, or with an inquiry reference in
  the subject from that inquiry's customer, are downloaded. The rest of the inbox is never
  read or stored. A **new Gmail account just for the business** is still better than a
  personal one, because the app password gives full access to the mailbox.
- **Resend extras:** delivery, bounces and failures are shown on each email, and emails that
  match no inquiry are listed under **Settings > Email**.
- Emails are stored as one private file per inquiry in Vercel Blob (`emails/<env>/`), and
  bodies are always shown as plain text.

### Alerts, password resets and templates

These need email to be set up (Settings > Email); until then the pages say so.

- **New inquiry alerts:** admins add an email address (Settings > Employees, or My account for
  yourself) and switch on "Email me when a new inquiry arrives". The earnings rate is never
  included.
- **Forgot password:** "Forgot password?" on the admin and investor sign-in pages emails a
  one-time link (valid 72 hours) to an active account with an email address. The page
  never reveals whether an account exists.
- **Email templates:** Master Admins change the wording of the inquiry acknowledgement,
  the new inquiry alert and the password reset email on **Settings > Email templates**,
  with placeholders, a preview and Reset to default.

### Setting up Gmail (now)

1. Use a Gmail account for the business. Turn on **2-Step Verification** for it
   (myaccount.google.com > Security).
2. Create an **app password**: myaccount.google.com/apppasswords, name it "Payout
   Calculator". Google shows 16 letters once.
3. In Vercel add `EMAIL_PROVIDER` = `gmail`, `GMAIL_USER` = the Gmail address, and
   `GMAIL_APP_PASSWORD` = the app password (`--sensitive`). Optionally add
   `EMAIL_SENDER_NAME`, the name customers see (for example your company name).
4. Redeploy, then open **Settings > Email**: Provider shows Gmail and both lines show On.
   Send yourself a test.

Gmail allows about 500 emails a day from a normal account.

### Switching to Resend (later)

1. Buy a domain, add it in Resend (resend.com/domains) and add the DNS records it shows.
2. In Vercel set `RESEND_API_KEY` (Full access), `EMAIL_FROM` (for example
   `inquiries@mail.<domain>`) and `EMAIL_REPLY_DOMAIN` (a receiving subdomain such as
   `reply.<domain>`).
3. In Resend add a webhook to `https://payout-calculator-steel.vercel.app/api/email/inbound`
   with the events `email.received`, `email.delivered`, `email.bounced`, `email.failed`
   and `email.complained`, and set its signing secret as `RESEND_WEBHOOK_SECRET`.
4. Change `EMAIL_PROVIDER` to `resend` and redeploy.

## Temporary: permanent delete

For now, Master Admins can **Delete permanently** an inquiry that is already in Deleted
inquiries (recorded in the audit log). This is marked TEMPORARY in the code
(`inquiries.purge` permission, `purgeInquiry`, `purgeInquiryAction`) and should be
removed before go-live.

## Seminar deck

`docs/Investment-Plans-Seminar.pptx` and `.pdf`: a 6-slide deck for investor
seminars. It covers how it works, one slide each for Quarterly, Half-Yearly and Yearly
payouts (what $25,000, $50,000 and $100,000 pay over 1 and 2 years, Earnings Only), and a
closing slide with the inquiry address, a QR code and the disclaimer. Speaker notes are
included. Figures use the production rates at the time it was made (8%, 9%, 10%); the
rates themselves are not shown.

To rebuild after a rate change: edit `RATES` in `docs/build-deck.cjs`, run it with
Node (it needs the `pptxgenjs` and `qrcode` packages), then make the PDF with
PowerPoint: `powershell -File docs/export-pdf.ps1 -Pptx <pptx> -Pdf <pdf> -ImageDir <folder>`.

## Data storage

Everything is stored as private JSON files in the Vercel Blob store
`payout-calculator-rates`: earnings rates, inquiries (one file each), admin users,
investors, emails, inquiry notes and activity, unread-inquiry notifications, and the audit log. Production, preview deployments and local
development use separate folders, so testing never touches live data.

## Demo data

`scripts/seed-demo.ts` adds demo data: 7 inquiries (3 new, 2 contacted, 2 converted), 2
deleted inquiries and 3 investors, with notes, calls, meetings and their activity. It needs
`BLOB_READ_WRITE_TOKEN` in `.env.local` (`npx vercel env pull .env.local`).

```bash
npm run seed:demo -- production
```

Use `local` or `preview` instead of `production` for those folders. Running it again
replaces the demo data; add `--remove` to remove it. It only touches its own records
(references `DE30000x`, investor ids `inv_demo…`, audit ids `demo-…`). Demo investors
have no password, so they cannot sign in to the portal.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `ADMIN_SESSION_SECRET` | Random value, at least 32 characters, that signs all sign-in sessions. Required. It also encrypts two-step sign-in secrets and investors' bank details: changing it means everyone sets up two-step sign-in again and investors send their bank details again. |
| `ADMIN_PASSWORD` | One-time bootstrap password for the first Master Admin (`apatel`), at least 12 characters. Not used once apatel has set a personal password. |
| `BLOB_READ_WRITE_TOKEN` | Access to the private Blob store. Added automatically when the store was connected. |
| `CRON_SECRET` | Random value, at least 16 characters, that Vercel Cron sends to the daily payout email job. Without it the job is refused. Secret. |
| `EMAIL_PROVIDER` | `gmail` or `resend`. Without it, Resend is used when set up, otherwise Gmail. Without either, no email is sent. |
| `EMAIL_SENDER_NAME` | Optional name customers see on emails and in the sign-off, e.g. `Acme Investments`. |
| `GMAIL_USER` | Gmail: the account address. |
| `GMAIL_APP_PASSWORD` | Gmail: an app password (needs 2-Step Verification). Secret. |
| `RESEND_API_KEY` | Resend: a "Full access" API key. Secret. |
| `EMAIL_FROM` | Resend: sender, e.g. `Acme Investments <inquiries@mail.acme.com>`. |
| `EMAIL_REPLY_DOMAIN` | Resend: domain that receives replies, e.g. `reply.acme.com`. |
| `RESEND_WEBHOOK_SECRET` | Resend: signing secret (`whsec_...`) of the webhook. Secret. |
| `TRADING_API_URL` | Optional: base address of the separate trading app for the Trading dashboard (no trailing slash), e.g. its ngrok tunnel. |
| `TRADING_API_TOKEN` | Optional: bearer token for that app's data API, matching its `EOD_EXCEL_API_TOKEN` (or an app key from its `EOD_EXCEL_APP_KEYS`). Secret. |
| `TRADING_APP_NAME` | Optional: only if you use an app key: this app's name exactly as listed for that key in `EOD_EXCEL_APP_KEYS`. When sent it must match, otherwise the trading app answers 401, so leave it empty with the shared token. |
| `TRADIER_PAPER_ACCESS_TOKEN` | Optional: Trading orders. The paper (sandbox) account's access token ("Suresh Tradier Paper"). Server only. Secret. |
| `TRADIER_PAPER_ACCOUNT_ID` | Optional: Trading orders. The paper (sandbox) account number; shown on the page masked. Secret. |
| `TRADIER_ACCESS_TOKEN` | Optional: Trading orders. The LIVE Tradier account's access token (the one the trading app uses; do not regenerate it). Server only. Secret. |
| `TRADIER_ACCOUNT_ID` | Optional: Trading orders. The Tradier account number ("Suresh Tradier Live"); shown on the page masked. Secret. |

Set a value with `npx vercel env add NAME production --sensitive` (you type the value),
then redeploy with `npx vercel deploy --prod`.

### Sign-in protection

- Sign-in, password changes and unlocking rates lock a client out for 15 minutes after
  5 wrong passwords (per server instance), with a 1-second wait after each wrong one.
- A Vercel Firewall rule, **Sign-in rate limit**, allows at most 20 POST requests per IP
  address per 5 minutes to `/admin` (admin sign-in), `/portal` (investor sign-in and
  password change) and `/setup` (setup links), counted together. An address that goes
  over is blocked from those requests for 15 minutes. Admin work on other pages (for
  example inquiries) does not count. The free (Hobby) plan allows one rate-limit rule,
  which is why the three pages share it. View or change it with
  `npx vercel firewall rules inspect "Sign-in rate limit"`, or in the Vercel dashboard
  under Firewall.
- Sessions are HTTP-only, SameSite=Strict, Secure cookies: `/admin` for admins and
  `/portal` for investors, valid for 8 hours.

For local development, put `ADMIN_PASSWORD` and `ADMIN_SESSION_SECRET` in
`.env.development.local`, and run `npx vercel env pull .env.local` for the Blob token.
Both files are git-ignored.

## Local development

Requires Node.js 20.19+ or 22.12+.

```bash
npm install
npm run dev
```

Then open http://localhost:3000 (and http://localhost:3000/admin).

### Checks

```bash
npm run lint        # ESLint
npm run typecheck   # TypeScript
npm test            # Vitest tests
npm run build       # Production build
```

`npm test` covers the calculation engine and date/holiday logic, the admin and investor
sign-in flow (including two-step sign-in), every role's permissions, inquiry-to-investor
conversion and renewals, and the portal's own actions (password change, statements,
contact/bank/privacy requests). The server-side tests run real store and auth logic
against a fake in-memory Blob store (`vi.mock("@vercel/blob", ...)`, see
`src/lib/server/rates-store.test.ts` and `src/lib/server/auth.test.ts`), not hand-stubbed
shortcuts. These checks are not yet wired to run automatically before a deployment (no CI
workflow yet).

**Accessibility:** a first WCAG 2.2 AA pass (the calculator, the inquiry form, `/privacy`,
and the admin and portal sign-in pages, live; the shared admin components by source
review) found no defects — labelled and grouped fields, visible focus, a properly
labelled and focus-trapped inquiry dialog, status shown with text as well as colour, and
scoped table headers. Not yet done: every signed-in page, real screen-reader testing, and
colour-contrast/touch-target measurement.

## Changing defaults

`src/lib/config.ts` holds the starting rates, the investment amount options, the default
amount, term, payout term and payout type, the accepted planned-investment-date
range, and `INTEREST_START_BUSINESS_DAYS` (how many business days after the investment
date earnings start). After a change, run the checks above and redeploy.

## Deploying updates

The site is hosted on Vercel as the `payout-calculator` project.

```bash
npx vercel login          # first time only
npx vercel deploy --prod
```

**Automatic deploys from GitHub:** connect the repository once in the Vercel dashboard
(Project Settings, then Git) or with `npx vercel git connect`. After that, every push to
`main` deploys to production.
