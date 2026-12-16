"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  parseOcc,
  bracketEconomics,
  bracketPrices,
  contractLabel,
  defaultShortStrike,
  midPrice,
  pickLongStrike,
  round2,
  spreadCredits,
  spreadEconomics,
  ticketProblems,
  type Bracket,
  type ChainOption,
  type EntryType,
  type OptionRight,
  type OptionTicket,
  type SpreadTicket,
  type Ticket,
} from "@/lib/tradier-orders";
import { payoffSpec, type PayoffSpec } from "@/lib/tradier-payoff";
import { card, dollars, input, label, parseInput, price, primaryButton, smallButton, toggle } from "./client";
import { PayoffButton } from "./PayoffChart";

/** SPX lists both SPX and SPXW for some dates: prefer the weekly (PM-settled) root, else the one with most strikes. */
function preferredRoot(options: ChainOption[]): string | null {
  const counts = new Map<string, number>();
  for (const o of options) counts.set(o.root, (counts.get(o.root) ?? 0) + 1);
  const roots = [...counts.keys()];
  if (roots.length === 0) return null;
  return roots.find((r) => r.endsWith("W")) ?? roots.sort((a, b) => (counts.get(b) ?? 0) - (counts.get(a) ?? 0))[0];
}

/** The contract at the money: the one whose strike is nearest spot. */
function nearestOption(options: ChainOption[], spot: number | null): ChainOption | null {
  if (spot === null || options.length === 0) return null;
  return options.reduce((best, o) => (Math.abs(o.strike - spot) < Math.abs(best.strike - spot) ? o : best));
}

/** A spread leg's box, one part per line: "Short (sell) - SPXW", the date, "6950 PUT", bid and ask. The short leg is the trade, so it is big and dark; the long one is quiet. */
function LegBox({ kind, option }: { kind: "short" | "long"; option: ChainOption | undefined }) {
  const occ = option ? parseOcc(option.symbol) : null;
  const short = kind === "short";
  return (
    <div className={short ? "rounded-xl border-2 border-red-700 bg-red-50 p-3 shadow-sm" : "rounded-xl border border-emerald-200 bg-emerald-50/60 p-2"}>
      <span className={`flex flex-wrap items-center gap-1.5 ${short ? "text-sm font-bold text-slate-900" : "text-xs font-semibold text-slate-700"}`}>
        <span className={short ? "rounded-md bg-red-800 px-2 py-0.5 text-xs uppercase tracking-wide text-white" : "text-[11px] uppercase tracking-wide text-emerald-800"}>
          {short ? "Short (sell)" : "Long (buy)"}
        </span>
        {occ ? `- ${occ.root}` : ""}
      </span>
      {occ ? (
        <>
          <span className={`block tabular-nums ${short ? "mt-1 text-sm text-slate-700" : "text-xs text-slate-600"}`}>{occ.expiration}</span>
          <span
            className={
              short
                ? "mt-1 inline-block rounded-md bg-red-800 px-2 py-0.5 text-lg font-extrabold tabular-nums tracking-wide text-white"
                : "block text-sm font-bold tabular-nums text-slate-800"
            }
          >
            {strikeText(occ.strike)} {occ.right === "call" ? "CALL" : "PUT"}
          </span>
        </>
      ) : (
        <span className="block text-slate-500">—</span>
      )}
      <span className={`block tabular-nums ${short ? "mt-1 text-xs text-slate-700" : "text-[11px] text-slate-500"}`}>
        Bid {price(option?.bid)} · Ask {price(option?.ask)}
      </span>
    </div>
  );
}

function strikeText(strike: number): string {
  return Number.isInteger(strike) ? String(strike) : String(Number(strike.toFixed(3)));
}

export function QuantityStepper({ value, onChange, id, min = 1, step = 1 }: { value: number; onChange: (n: number) => void; id: string; min?: number; step?: number }) {
  return (
    <div className="mt-1 flex items-center gap-1">
      <button type="button" className={smallButton} aria-label="Less" onClick={() => onChange(Math.max(min, value - step))}>
        −
      </button>
      <input
        id={id}
        className={`${input} w-20 text-center tabular-nums`}
        inputMode="numeric"
        value={String(value)}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/[^0-9]/g, ""));
          onChange(Number.isFinite(n) ? n : 0);
        }}
      />
      <button type="button" className={smallButton} aria-label="More" onClick={() => onChange(value + step)}>
        +
      </button>
    </div>
  );
}

export function EntryToggle({ value, onChange }: { value: EntryType; onChange: (v: EntryType) => void }) {
  return (
    <div className="mt-1 flex gap-1.5" role="group" aria-label="Order type">
      <button type="button" className={toggle(value === "limit")} aria-pressed={value === "limit"} onClick={() => onChange("limit")}>
        Limit
      </button>
      <button type="button" className={toggle(value === "market")} aria-pressed={value === "market"} onClick={() => onChange("market")}>
        Market
      </button>
    </div>
  );
}

export function Problems({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-amber-800">
      {items.map((p) => (
        <li key={p}>{p}</li>
      ))}
    </ul>
  );
}

/** TP / SL inputs (percent or exact price) and the economics of a bought position. */
export function BracketFields({
  entry,
  quantity,
  multiplier,
  tpPct,
  slPct,
  tpExact,
  slExact,
  onChange,
}: {
  entry: number | null;
  quantity: number;
  multiplier: number;
  tpPct: string;
  slPct: string;
  tpExact: string;
  slExact: string;
  onChange: (patch: Partial<{ tpPct: string; slPct: string; tpExact: string; slExact: string }>) => void;
}) {
  const ids = { tpPct: useId(), tpExact: useId(), slPct: useId(), slExact: useId() };
  const { takeProfit, stopLoss } = bracketPrices({
    entry,
    takeProfitPercent: parseInput(tpPct) ?? 0,
    stopLossPercent: parseInput(slPct) ?? 0,
    takeProfitPrice: parseInput(tpExact),
    stopLossPrice: parseInput(slExact),
  });
  const eco = bracketEconomics({ entry, takeProfit, stopLoss, quantity, multiplier });
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <label htmlFor={ids.tpPct} className={label}>
            TP %
          </label>
          <input id={ids.tpPct} className={`${input} mt-1`} inputMode="decimal" value={tpPct} onChange={(e) => onChange({ tpPct: e.target.value })} />
        </div>
        <div>
          <label htmlFor={ids.tpExact} className={label}>
            TP price
          </label>
          <input id={ids.tpExact} className={`${input} mt-1`} inputMode="decimal" placeholder={price(takeProfit)} value={tpExact} onChange={(e) => onChange({ tpExact: e.target.value })} />
        </div>
        <div>
          <label htmlFor={ids.slPct} className={label}>
            SL %
          </label>
          <input id={ids.slPct} className={`${input} mt-1`} inputMode="decimal" value={slPct} onChange={(e) => onChange({ slPct: e.target.value })} />
        </div>
        <div>
          <label htmlFor={ids.slExact} className={label}>
            SL price
          </label>
          <input id={ids.slExact} className={`${input} mt-1`} inputMode="decimal" placeholder={price(stopLoss)} value={slExact} onChange={(e) => onChange({ slExact: e.target.value })} />
        </div>
      </div>
      <p className="mt-2 text-xs text-slate-500">An exact price wins over the percent. TP {price(takeProfit)} · SL {price(stopLoss)}</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-slate-500">Entry cost</dt>
          <dd className="font-medium tabular-nums">{dollars(eco.cost)}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Profit at TP</dt>
          <dd className="font-medium tabular-nums text-emerald-700">{dollars(eco.profitAtTp)}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Loss at SL</dt>
          <dd className="font-medium tabular-nums text-red-700">{dollars(eco.lossAtSl)}</dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Reward : risk</dt>
          <dd className="font-medium tabular-nums">{eco.rewardRisk === null ? "—" : `${eco.rewardRisk.toFixed(2)} : 1`}</dd>
        </div>
      </dl>
    </div>
  );
}

export function useBracketState(defaultPercent: string) {
  const [state, setState] = useState({ tpPct: defaultPercent, slPct: defaultPercent, tpExact: "", slExact: "" });
  const update = (patch: Partial<typeof state>) => setState((s) => ({ ...s, ...patch }));
  return [state, update] as const;
}

// ---------------------------------------------------------------- Strike ladder

function Ladder({
  options,
  spot,
  scrollKey,
  selected,
  marks,
  onPick,
}: {
  options: ChainOption[];
  spot: number | null;
  scrollKey: string;
  selected: string | null;
  marks: Record<string, "short" | "long">;
  onPick: (option: ChainOption) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const nearestRef = useRef<HTMLTableRowElement>(null);
  const scrolledFor = useRef<string | null>(null);
  const nearest = useMemo(() => nearestOption(options, spot)?.symbol ?? null, [options, spot]);
  /** At the money (the strike nearest spot), out of the money (a call above spot, a put below), or in the money. */
  const moneyness = (o: ChainOption): "atm" | "otm" | "itm" | null => {
    if (spot === null) return null;
    if (o.symbol === nearest) return "atm";
    return (o.right === "call" ? o.strike > spot : o.strike < spot) ? "otm" : "itm";
  };

  // Bring the strike nearest spot into view once per expiration / side / root.
  useEffect(() => {
    if (!nearest || scrolledFor.current === scrollKey) return;
    const container = containerRef.current;
    const row = nearestRef.current;
    if (container && row) {
      container.scrollTop = row.offsetTop - container.clientHeight / 2 + row.clientHeight / 2;
      scrolledFor.current = scrollKey;
    }
  }, [nearest, scrollKey]);

  const th = "sticky top-0 bg-white px-2 py-1.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-500";
  // Side by side with the ticket (lg), the list fills the ticket's height and scrolls inside; stacked, it stops at 28rem.
  return (
    <div
      ref={containerRef}
      className="relative max-h-[28rem] overflow-auto rounded-xl border border-slate-200 lg:max-h-none lg:min-h-[28rem] lg:grow lg:basis-0"
    >
      <table className="min-w-full">
        <thead>
          <tr>
            <th className={`${th} text-left`}>Strike</th>
            <th className={th}>Bid</th>
            <th className={th}>Ask</th>
            <th className={th}>Last</th>
            <th className={th}>Delta</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {options.map((o) => {
            const mark = marks[o.symbol];
            const isSelected = selected === o.symbol;
            // The background only says where the strike is: ITM light green, ATM a darker green with a green edge, OTM white.
            // The picked contract and a spread's legs get a bar on the strike cell instead, so they never hide the green.
            const money = moneyness(o);
            const tone =
              money === "atm" ? "bg-green-300 hover:bg-green-400" : money === "itm" ? "bg-green-100 hover:bg-green-200" : "hover:bg-slate-50";
            const bar = mark === "short" ? "border-l-red-500" : mark === "long" ? "border-l-emerald-500" : isSelected ? "border-l-blue-500" : "border-l-transparent";
            return (
              <tr
                key={o.symbol}
                ref={o.symbol === nearest ? nearestRef : undefined}
                className={`cursor-pointer text-sm tabular-nums ${tone} ${o.symbol === nearest ? "border-y-2 border-green-600" : ""}`}
                onClick={() => onPick(o)}
                aria-selected={isSelected || Boolean(mark)}
              >
                <td className={`border-l-4 px-2 py-1 text-left font-semibold text-slate-900 ${bar}`}>
                  {/* The row takes the click; the button makes it reachable by keyboard (its click bubbles to the row). */}
                  <button type="button" className="w-full text-left focus:outline-none focus-visible:underline">
                    {strikeText(o.strike)}
                    {mark && <span className={`ml-1.5 text-xs font-bold uppercase ${mark === "short" ? "text-red-700" : "text-emerald-700"}`}>{mark}</span>}
                    {isSelected && !mark && <span className="ml-1.5 text-xs font-bold uppercase text-blue-700">picked</span>}
                    {o.symbol === nearest && <span className="ml-1.5 text-xs font-normal text-green-900">≈ spot</span>}
                  </button>
                </td>
                <td className="px-2 py-1 text-right">{price(o.bid)}</td>
                <td className="px-2 py-1 text-right">{price(o.ask)}</td>
                <td className="px-2 py-1 text-right text-slate-600">{price(o.last)}</td>
                <td className="px-2 py-1 text-right text-slate-600">{o.delta === null ? "—" : o.delta.toFixed(2)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {spot !== null && (
        <p className="sticky bottom-0 flex flex-wrap gap-x-3 gap-y-1 border-t border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-600">
          <span className="flex items-center gap-1">
            <span className="inline-block h-3 w-3 rounded-sm border border-green-500 bg-green-300" aria-hidden /> ATM
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-3 w-3 rounded-sm border border-slate-300 bg-white" aria-hidden /> OTM
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-3 w-3 rounded-sm border border-green-300 bg-green-100" aria-hidden /> ITM
          </span>
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Limit price buttons

const PRICE_STEPS = [0.05, 0.1, 0.5, 1];

/** A row of limit price buttons: red −.05 −.10 −.50 −1 above the field, green +.05 +.10 +.50 +1 below it. */
function PriceSteps({ direction, disabled, onStep }: { direction: 1 | -1; disabled: boolean; onStep: (by: number) => void }) {
  const tone =
    direction === 1
      ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
      : "border-red-300 bg-red-50 text-red-800 hover:bg-red-100";
  return (
    <div className="grid max-w-64 grid-cols-4 gap-1" role="group" aria-label={direction === 1 ? "Raise the price" : "Lower the price"}>
      {PRICE_STEPS.map((step) => (
        <button
          key={step}
          type="button"
          className={`rounded-lg border px-1.5 py-1.5 text-sm font-semibold tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 disabled:cursor-not-allowed disabled:opacity-50 ${tone}`}
          aria-label={`Price ${direction === 1 ? "up" : "down"} ${step.toFixed(2)}`}
          disabled={disabled}
          onClick={() => onStep(direction * step)}
        >
          {direction === 1 ? "+" : "−"}
          {step < 1 ? step.toFixed(2).slice(1) : step}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- The view

export function OptionsView({
  chain,
  chainError,
  chainLoading,
  spot,
  expiration,
  right,
  onRightChange,
  ticketMode,
  onTicketModeChange,
  onRefreshChain,
  onSubmit,
  onPayoff,
}: {
  chain: ChainOption[] | null;
  chainError: string | null;
  chainLoading: boolean;
  spot: number | null;
  expiration: string | null;
  right: OptionRight;
  onRightChange: (right: OptionRight) => void;
  ticketMode: "single" | "spread";
  onTicketModeChange: (mode: "single" | "spread") => void;
  onRefreshChain: () => Promise<ChainOption[] | null>;
  onSubmit: (ticket: Ticket) => void;
  onPayoff: (spec: PayoffSpec) => void;
}) {
  const [rootChoice, setRootChoice] = useState<string | null>(null);
  const sideOptions = useMemo(() => (chain ?? []).filter((o) => o.right === right), [chain, right]);
  const roots = useMemo(() => [...new Set(sideOptions.map((o) => o.root))].sort(), [sideOptions]);
  const root = rootChoice && roots.includes(rootChoice) ? rootChoice : preferredRoot(sideOptions);
  const options = useMemo(() => sideOptions.filter((o) => o.root === root).sort((a, b) => a.strike - b.strike), [sideOptions, root]);
  const strikes = useMemo(() => options.map((o) => o.strike), [options]);
  const byStrike = (strike: number | null) => (strike === null ? undefined : options.find((o) => Math.abs(o.strike - strike) < 1e-9));

  // ---- single option
  const [choice, setChoice] = useState<string | null>(null);
  const selectedOption = options.find((o) => o.symbol === choice) ?? null;
  /** Only a contract on the ladder shown: never one left over from another date or side. */
  const selected = selectedOption?.symbol ?? null;
  // Nothing picked on this ladder yet: start at the money. Picked once, so the contract does not change under the user when spot moves.
  const atm = selectedOption ? null : nearestOption(options, spot);
  if (atm) setChoice(atm.symbol);
  const liveMid = selectedOption ? midPrice(selectedOption) : null;
  const [priceEdit, setPriceEdit] = useState<{ symbol: string; text: string } | null>(null);
  const priceText = selected && priceEdit?.symbol === selected ? priceEdit.text : liveMid !== null ? round2(liveMid).toFixed(2) : "";
  const [entry, setEntry] = useState<EntryType>("limit");
  const [quantity, setQuantity] = useState(1);
  const [bracket, setBracket] = useBracketState("50");
  const ids = { price: useId(), qty: useId(), sqty: useId(), width: useId(), credit: useId() };

  const pick = (option: ChainOption) => {
    if (ticketMode === "single") {
      setChoice(option.symbol);
      const mid = midPrice(option);
      setPriceEdit({ symbol: option.symbol, text: mid !== null ? round2(mid).toFixed(2) : "" });
    } else {
      setShortChoice(option.strike);
      resetCredit(option.strike, widthValue);
    }
  };

  const limitPrice = parseInput(priceText);
  const stepPrice = (by: number) => {
    if (selected) setPriceEdit({ symbol: selected, text: Math.max(0.05, round2((limitPrice ?? 0) + by)).toFixed(2) });
  };
  const reference = entry === "limit" ? limitPrice : liveMid !== null ? round2(liveMid) : null;
  const { takeProfit, stopLoss } = bracketPrices({
    entry: reference,
    takeProfitPercent: parseInput(bracket.tpPct) ?? 0,
    stopLossPercent: parseInput(bracket.slPct) ?? 0,
    takeProfitPrice: parseInput(bracket.tpExact),
    stopLossPrice: parseInput(bracket.slExact),
  });
  const optionTicket = (kind: Bracket): OptionTicket => ({
    kind: "option",
    optionSymbol: selected ?? "",
    quantity,
    entry,
    price: entry === "limit" ? limitPrice : null,
    referencePrice: reference,
    bracket: kind,
    takeProfit: kind === "none" ? null : takeProfit,
    stopLoss: kind === "otoco" ? stopLoss : null,
  });
  const baseProblems = selected ? ticketProblems(optionTicket("none")) : [];
  const otocoProblems = selected ? ticketProblems(optionTicket("otoco")).filter((p) => !baseProblems.includes(p)) : [];
  const otoProblems = selected ? ticketProblems(optionTicket("oto")) : ["x"];

  const fetchPrice = async () => {
    const fresh = await onRefreshChain();
    const option = fresh?.find((o) => o.symbol === selected);
    const mid = option ? midPrice(option) : null;
    if (selected) setPriceEdit({ symbol: selected, text: mid !== null ? round2(mid).toFixed(2) : "" });
  };

  // ---- credit spread
  const [shortChoice, setShortChoice] = useState<number | null>(null);
  const [widthText, setWidthText] = useState("25");
  const widthValue = parseInput(widthText) ?? 0;
  const [spreadQty, setSpreadQty] = useState(1);
  const [spreadEntry, setSpreadEntry] = useState<EntryType>("limit");
  const shortStrike = shortChoice !== null && byStrike(shortChoice) ? shortChoice : defaultShortStrike(strikes, spot, right);
  const longStrike = shortStrike !== null ? pickLongStrike(strikes, shortStrike, widthValue, right) : null;
  const shortOption = byStrike(shortStrike);
  const longOption = byStrike(longStrike);
  const credits = shortOption && longOption ? spreadCredits(shortOption, longOption) : { natural: null, mid: null, far: null };
  const pairKey = `${shortOption?.symbol ?? ""}|${longOption?.symbol ?? ""}`;
  const [creditEdit, setCreditEdit] = useState<{ pair: string; text: string } | null>(null);
  const creditText = creditEdit?.pair === pairKey ? creditEdit.text : credits.mid !== null ? credits.mid.toFixed(2) : "";
  const credit = parseInput(creditText);

  /** After the short strike or width changes: start the limit credit at the new pair's mid. */
  function resetCredit(nextShort: number | null, nextWidth: number) {
    const s = byStrike(nextShort);
    const lStrike = nextShort !== null ? pickLongStrike(strikes, nextShort, nextWidth, right) : null;
    const l = byStrike(lStrike);
    if (!s || !l) return setCreditEdit(null);
    const mid = spreadCredits(s, l).mid;
    setCreditEdit({ pair: `${s.symbol}|${l.symbol}`, text: mid !== null ? mid.toFixed(2) : "" });
  }

  const spreadTicket: SpreadTicket = {
    kind: "spread",
    shortSymbol: shortOption?.symbol ?? "",
    longSymbol: longOption?.symbol ?? "",
    quantity: spreadQty,
    entry: spreadEntry,
    credit: spreadEntry === "limit" ? credit : null,
  };
  const spreadIssues = ticketProblems(spreadTicket);
  const economicsCredit = spreadEntry === "limit" ? credit : credits.mid;
  const eco =
    shortStrike !== null && longStrike !== null
      ? spreadEconomics({ shortStrike, longStrike, right, credit: economicsCredit, quantity: spreadQty })
      : null;

  const strikeStep = useMemo(() => {
    let step = Infinity;
    for (let i = 1; i < strikes.length; i++) step = Math.min(step, strikes[i] - strikes[i - 1]);
    return Number.isFinite(step) && step > 0 ? round2(step) : 1;
  }, [strikes]);
  const widthChips = [...new Set([1, 2, 5, 10].map((m) => round2(m * Math.max(strikeStep, 1))))];

  const fetchCredit = async () => {
    const fresh = await onRefreshChain();
    const s = fresh?.find((o) => o.symbol === shortOption?.symbol);
    const l = fresh?.find((o) => o.symbol === longOption?.symbol);
    if (s && l) {
      const mid = spreadCredits(s, l).mid;
      setCreditEdit({ pair: pairKey, text: mid !== null ? mid.toFixed(2) : "" });
    }
  };

  const spreadPayoff =
    shortOption && longOption && economicsCredit !== null
      ? payoffSpec({
          title: `Ticket: ${right === "put" ? "Put" : "Call"} credit spread ${shortStrike}/${longStrike}`,
          legs: [
            { symbol: shortOption.symbol, quantity: -spreadQty },
            { symbol: longOption.symbol, quantity: spreadQty },
          ],
          cash: economicsCredit * 100 * spreadQty,
          nowPnl: null,
          basis: spreadEntry === "limit" ? `the limit credit, ${economicsCredit.toFixed(2)}` : `the mid credit, ${economicsCredit.toFixed(2)} (a market order fills at whatever the market gives)`,
        })
      : null;

  const marks: Record<string, "short" | "long"> = {};
  if (ticketMode === "spread") {
    if (shortOption) marks[shortOption.symbol] = "short";
    if (longOption) marks[longOption.symbol] = "long";
  }

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <section className={`${card} flex flex-col`} aria-labelledby="ladder-title">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 id="ladder-title" className="text-base font-semibold text-slate-900">
            {right === "call" ? "Calls" : "Puts"} {expiration ?? ""}
          </h2>
          {roots.length > 1 && (
            <div className="flex gap-1.5" role="group" aria-label="Option root">
              {roots.map((r) => (
                <button key={r} type="button" className={toggle(r === root)} aria-pressed={r === root} onClick={() => setRootChoice(r)}>
                  {r}
                </button>
              ))}
            </div>
          )}
        </div>
        {chainError && (
          <p role="alert" className="mb-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {chainError}
            {chain ? " Showing the last good chain (stale)." : ""}
          </p>
        )}
        {!expiration ? (
          <p className="text-sm text-slate-500">Pick an expiration.</p>
        ) : chain === null ? (
          <p className="text-sm text-slate-500">{chainLoading ? "Loading the chain…" : "No chain yet."}</p>
        ) : options.length === 0 ? (
          <p className="text-sm text-slate-500">No {right}s listed for this expiration.</p>
        ) : (
          <Ladder
            options={options}
            spot={spot}
            scrollKey={`${expiration}|${right}|${root}`}
            selected={ticketMode === "single" ? selected : null}
            marks={marks}
            onPick={pick}
          />
        )}
        <p className="mt-2 text-xs text-slate-500">Click a row to {ticketMode === "single" ? "select that contract" : "make it the short strike"}. Refreshes every 5 s.</p>
      </section>

      <div>
        <section className={card} aria-labelledby="ticket-title">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 id="ticket-title" className="text-base font-semibold text-slate-900">
              Ticket
            </h2>
            <div className="flex gap-1.5" role="group" aria-label="Ticket kind">
              <button type="button" className={toggle(ticketMode === "single")} aria-pressed={ticketMode === "single"} onClick={() => onTicketModeChange("single")}>
                Single option
              </button>
              <button type="button" className={toggle(ticketMode === "spread")} aria-pressed={ticketMode === "spread"} onClick={() => onTicketModeChange("spread")}>
                Credit spread
              </button>
            </div>
          </div>

          {ticketMode === "single" ? (
            <div className="space-y-3">
              <p className="text-sm">
                <span className={label}>Contract (buy to open)</span>
                <span className="mt-1 block font-semibold text-slate-900">
                  {selectedOption ? contractLabel(selectedOption.symbol) : "Click a strike in the ladder"}
                </span>
                {selectedOption && (
                  <span className="text-xs text-slate-500">
                    Bid {price(selectedOption.bid)} · Ask {price(selectedOption.ask)} · Mid {price(liveMid)} · Last {price(selectedOption.last)}
                  </span>
                )}
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <span className={label}>Entry</span>
                  <EntryToggle value={entry} onChange={setEntry} />
                </div>
                <div>
                  <label htmlFor={ids.qty} className={label}>
                    Quantity
                  </label>
                  <QuantityStepper id={ids.qty} value={quantity} onChange={setQuantity} />
                </div>
              </div>
              {entry === "limit" && (
                <div>
                  <label htmlFor={ids.price} className={label}>
                    Limit price
                  </label>
                  <div className="mt-1 space-y-1">
                    <PriceSteps direction={-1} disabled={!selected} onStep={stepPrice} />
                    <div className="flex max-w-64 items-center gap-1">
                      <input
                        id={ids.price}
                        className={`${input} min-w-0 text-center font-semibold tabular-nums`}
                        inputMode="decimal"
                        value={priceText}
                        disabled={!selected}
                        onChange={(e) => selected && setPriceEdit({ symbol: selected, text: e.target.value })}
                      />
                      <button type="button" className={`${smallButton} shrink-0`} disabled={!selected} onClick={() => void fetchPrice()}>
                        Fetch price
                      </button>
                    </div>
                    <PriceSteps direction={1} disabled={!selected} onStep={stepPrice} />
                  </div>
                </div>
              )}
              <BracketFields entry={reference} quantity={quantity} multiplier={100} {...bracket} onChange={setBracket} />
              <div className="flex flex-wrap gap-2">
                <button type="button" className={primaryButton} disabled={!selected || baseProblems.length > 0} onClick={() => onSubmit(optionTicket("none"))}>
                  Buy
                </button>
                <button type="button" className={primaryButton} disabled={!selected || otoProblems.length > 0} onClick={() => onSubmit(optionTicket("oto"))}>
                  OTO (+ take-profit)
                </button>
                <button
                  type="button"
                  className={primaryButton}
                  disabled={!selected || baseProblems.length + otocoProblems.length > 0}
                  onClick={() => onSubmit(optionTicket("otoco"))}
                >
                  OTOCO (+ TP and stop)
                </button>
              </div>
              <Problems items={[...baseProblems, ...otocoProblems]} />
              <p className="text-xs text-slate-500">Buy is a plain order with no take-profit or stop. Every button opens a confirmation first.</p>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <span className={label}>Spread</span>
                <div className="mt-1 flex gap-1.5" role="group" aria-label="Spread type">
                  <button type="button" className={toggle(right === "put")} aria-pressed={right === "put"} onClick={() => onRightChange("put")}>
                    Put credit spread
                  </button>
                  <button type="button" className={toggle(right === "call")} aria-pressed={right === "call"} onClick={() => onRightChange("call")}>
                    Call credit spread
                  </button>
                </div>
              </div>
              {/* The short leg is the trade (it brings the credit): wider and stronger; the long leg is its protection, narrower and quieter. */}
              <div className="grid grid-cols-[3fr_2fr] items-stretch gap-3 text-sm">
                <LegBox kind="short" option={shortOption} />
                <LegBox kind="long" option={longOption} />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor={ids.width} className={label}>
                    Width
                  </label>
                  <input
                    id={ids.width}
                    className={`${input} mt-1 w-24`}
                    inputMode="decimal"
                    value={widthText}
                    onChange={(e) => {
                      setWidthText(e.target.value);
                      resetCredit(shortStrike, parseInput(e.target.value) ?? 0);
                    }}
                  />
                  <div className="mt-1 flex flex-wrap gap-1">
                    {widthChips.map((w) => (
                      <button
                        key={w}
                        type="button"
                        className={toggle(widthValue === w)}
                        onClick={() => {
                          setWidthText(String(w));
                          resetCredit(shortStrike, w);
                        }}
                      >
                        {w}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label htmlFor={ids.sqty} className={label}>
                    Quantity
                  </label>
                  <QuantityStepper id={ids.sqty} value={spreadQty} onChange={setSpreadQty} />
                </div>
              </div>
              <dl className="grid grid-cols-3 gap-2 text-sm">
                {(
                  [
                    ["Natural", credits.natural],
                    ["Mid", credits.mid],
                    ["Far", credits.far],
                  ] as const
                ).map(([name, value]) => (
                  <div key={name} className="rounded-lg border border-slate-200 p-2 text-center">
                    <dt className="text-xs text-slate-500">{name} credit</dt>
                    <dd className="font-semibold tabular-nums">{price(value)}</dd>
                  </div>
                ))}
              </dl>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <span className={label}>Order</span>
                  <EntryToggle value={spreadEntry} onChange={setSpreadEntry} />
                </div>
                {spreadEntry === "limit" && (
                  <div>
                    <label htmlFor={ids.credit} className={label}>
                      Limit credit
                    </label>
                    <div className="mt-1 flex items-center gap-1">
                      <input
                        id={ids.credit}
                        className={`${input} w-24 text-center tabular-nums`}
                        inputMode="decimal"
                        value={creditText}
                        onChange={(e) => setCreditEdit({ pair: pairKey, text: e.target.value })}
                      />
                      <button type="button" className={smallButton} onClick={() => void fetchCredit()}>
                        Fetch price
                      </button>
                    </div>
                  </div>
                )}
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-4">
                <div>
                  <dt className="text-xs text-slate-500">Max profit</dt>
                  <dd className="font-medium tabular-nums text-emerald-700">{dollars(eco?.maxProfit)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Max loss</dt>
                  <dd className="font-medium tabular-nums text-red-700">{dollars(eco?.maxLoss)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Break-even</dt>
                  <dd className="font-medium tabular-nums">{price(eco?.breakEven)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Return on risk</dt>
                  <dd className="flex items-center gap-2 font-medium tabular-nums">
                    {eco?.returnOnRisk == null ? "—" : `${(eco.returnOnRisk * 100).toFixed(1)}%`}
                    <PayoffButton disabled={spreadPayoff === null} onClick={() => spreadPayoff && onPayoff(spreadPayoff)} />
                  </dd>
                </div>
              </dl>
              {spreadEntry === "market" && <p className="text-xs text-slate-500">Figures above use the mid credit; a market order fills at whatever the market gives.</p>}
              <button type="button" className={primaryButton} disabled={spreadIssues.length > 0} onClick={() => onSubmit(spreadTicket)}>
                Sell credit spread
              </button>
              <Problems items={spreadIssues} />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
