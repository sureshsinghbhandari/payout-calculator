"use client";

import { useId, useState } from "react";
import { bracketPrices, formatOrderPrice, ticketProblems, type Bracket, type EntryType, type Quote, type StockTicket, type Ticket } from "@/lib/tradier-orders";
import { card, input, label, parseInput, price, primaryButton, toggle } from "./client";
import { BracketFields, EntryToggle, Problems, QuantityStepper, useBracketState } from "./OptionsView";

function QuoteCard({ symbol, quote, error, loading }: { symbol: string; quote: Quote | null; error: string | null; loading: boolean }) {
  const change = quote?.change ?? null;
  const tone = change === null || change === 0 ? "text-slate-700" : change > 0 ? "text-emerald-700" : "text-red-700";
  const items: [string, string][] = [
    ["Bid", price(quote?.bid)],
    ["Ask", price(quote?.ask)],
    ["Open", price(quote?.open)],
    ["High", price(quote?.high)],
    ["Low", price(quote?.low)],
    ["Prev close", price(quote?.prevClose)],
    ["Volume", quote?.volume === null || quote?.volume === undefined ? "—" : quote.volume.toLocaleString("en-US")],
  ];
  return (
    <section className={card} aria-labelledby="quote-title">
      <h2 id="quote-title" className="text-base font-semibold text-slate-900">
        {symbol}
        {quote?.description && <span className="ml-2 text-sm font-normal text-slate-500">{quote.description}</span>}
      </h2>
      {error && (
        <p role="alert" className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {error}
          {quote ? " Showing the last good quote (stale)." : ""}
        </p>
      )}
      {!quote ? (
        <p className="mt-2 text-sm text-slate-500">{loading ? "Loading the quote…" : "No quote for this symbol."}</p>
      ) : (
        <>
          <p className="mt-2 flex items-baseline gap-3">
            <span className="text-3xl font-semibold tabular-nums text-slate-900">{price(quote.last)}</span>
            <span className={`text-sm font-semibold tabular-nums ${tone}`}>
              {change === null ? "—" : `${change > 0 ? "+" : ""}${change.toFixed(2)}`}
              {quote.changePercent !== null ? ` (${quote.changePercent > 0 ? "+" : ""}${quote.changePercent.toFixed(2)}%)` : ""}
            </span>
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
            {items.map(([name, value]) => (
              <div key={name}>
                <dt className="text-xs text-slate-500">{name}</dt>
                <dd className="font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <p className="mt-3 text-xs text-slate-500">Refreshes every 5 s.</p>
    </section>
  );
}

/** Stock quote and ticket: Buy / Sell, Market / Limit, with OTO / OTOCO brackets (always a buy entry). */
export function StocksView({
  symbol,
  quote,
  quoteError,
  quoteLoading,
  onSubmit,
  belowTicket,
}: {
  symbol: string;
  quote: Quote | null;
  quoteError: string | null;
  quoteLoading: boolean;
  onSubmit: (ticket: Ticket) => void;
  belowTicket: React.ReactNode;
}) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [entry, setEntry] = useState<EntryType>("limit");
  const [quantity, setQuantity] = useState(10);
  const [priceEdit, setPriceEdit] = useState<{ symbol: string; text: string } | null>(null);
  const last = quote?.symbol === symbol ? quote.last : null;
  const priceText = priceEdit?.symbol === symbol ? priceEdit.text : last !== null ? formatOrderPrice(last, "stock") : "";
  const [bracket, setBracket] = useBracketState("5");
  const ids = { price: useId(), qty: useId() };

  const limitPrice = parseInput(priceText);
  const reference = entry === "limit" ? limitPrice : last;
  const { takeProfit, stopLoss } = bracketPrices({
    entry: reference,
    takeProfitPercent: parseInput(bracket.tpPct) ?? 0,
    stopLossPercent: parseInput(bracket.slPct) ?? 0,
    takeProfitPrice: parseInput(bracket.tpExact),
    stopLossPrice: parseInput(bracket.slExact),
  });
  const ticket = (kind: Bracket): StockTicket => ({
    kind: "stock",
    symbol,
    side: kind === "none" ? side : "buy",
    quantity,
    entry,
    price: entry === "limit" ? limitPrice : null,
    referencePrice: reference,
    bracket: kind,
    takeProfit: kind === "none" ? null : takeProfit,
    stopLoss: kind === "otoco" ? stopLoss : null,
  });
  const plainProblems = ticketProblems(ticket("none"));
  const otoProblems = ticketProblems(ticket("oto"));
  const otocoProblems = ticketProblems(ticket("otoco"));

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <QuoteCard symbol={symbol} quote={quote?.symbol === symbol ? quote : null} error={quoteError} loading={quoteLoading} />
      <div className="space-y-4">
        <section className={card} aria-labelledby="stock-ticket-title">
          <h2 id="stock-ticket-title" className="mb-3 text-base font-semibold text-slate-900">
            Stock ticket: {symbol}
          </h2>
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <span className={label}>Side</span>
                <div className="mt-1 flex gap-1.5" role="group" aria-label="Side">
                  <button type="button" className={toggle(side === "buy")} aria-pressed={side === "buy"} onClick={() => setSide("buy")}>
                    Buy
                  </button>
                  <button type="button" className={toggle(side === "sell")} aria-pressed={side === "sell"} onClick={() => setSide("sell")}>
                    Sell
                  </button>
                </div>
              </div>
              <div>
                <span className={label}>Order</span>
                <EntryToggle value={entry} onChange={setEntry} />
              </div>
              <div>
                <label htmlFor={ids.qty} className={label}>
                  Shares
                </label>
                <QuantityStepper id={ids.qty} value={quantity} onChange={setQuantity} />
              </div>
            </div>
            {entry === "limit" && (
              <div>
                <label htmlFor={ids.price} className={label}>
                  Limit price
                </label>
                <input
                  id={ids.price}
                  className={`${input} mt-1 w-32 tabular-nums`}
                  inputMode="decimal"
                  value={priceText}
                  onChange={(e) => setPriceEdit({ symbol, text: e.target.value })}
                />
              </div>
            )}
            <BracketFields entry={reference} quantity={quantity} multiplier={1} {...bracket} onChange={setBracket} />
            <div className="flex flex-wrap gap-2">
              <button type="button" className={primaryButton} disabled={plainProblems.length > 0} onClick={() => onSubmit(ticket("none"))}>
                {side === "buy" ? "Buy" : "Sell"}
              </button>
              <button type="button" className={primaryButton} disabled={side !== "buy" || otoProblems.length > 0} onClick={() => onSubmit(ticket("oto"))}>
                OTO (buy + take-profit)
              </button>
              <button type="button" className={primaryButton} disabled={side !== "buy" || otocoProblems.length > 0} onClick={() => onSubmit(ticket("otoco"))}>
                OTOCO (buy + TP and stop)
              </button>
            </div>
            <Problems items={[...new Set([...plainProblems, ...(side === "buy" ? otocoProblems : [])])]} />
            <p className="text-xs text-slate-500">
              {side === "sell" ? "Brackets always buy first, so they are off while Sell is chosen. " : ""}Every button opens a LIVE confirmation first.
            </p>
          </div>
        </section>
        {belowTicket}
      </div>
    </div>
  );
}
