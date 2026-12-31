/* Ganak: today's gold/silver and currency rates → rates.json (read by index.html, see AUTO there).
   Sources (free, no key):
   - currencies: Nepal Rastra Bank, buying rate — https://www.nrb.org.np/api/forex/v1/rates
   - gold/silver: FENEGOSIDA's daily rate, from PriceNepal's RSS — https://www.pricenepal.com/?feed=gold-rate
   A source that fails, or gives a number outside the sane range, leaves the last good value and its own date in place. */
import { readFileSync, writeFileSync } from "node:fs";
const file = process.argv[2];
let old = {}; try { old = JSON.parse(readFileSync(file, "utf8")); } catch { }
const out = { v: 1, metal: old.metal || null, fx: old.fx || null };
const NPT = d => new Date(d.getTime() + 345 * 60000).toISOString().slice(0, 10);
const today = NPT(new Date());
const get = async (u, kind) => {
  for (let n = 1; ; n++) {   /* the bank's server drops a connection now and then: up to five tries, a little further apart each time */
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(25000), headers: { "user-agent": "ganak-rates/1.0" } });
      if (!r.ok) throw new Error("status " + r.status);
      return kind === "json" ? await r.json() : await r.text();
    } catch (e) {
      const why = new URL(u).host + ": " + e.message + (e.cause && e.cause.code ? " " + e.cause.code : "");
      if (n === 5) throw new Error(why);
      console.log("try " + n + " failed, " + why);
      await new Promise(done => setTimeout(done, n * 8000));
    }
  }
};
const within = (x, lo, hi) => Number.isFinite(x) && x >= lo && x <= hi;
/* a jump of more than 15% against the last good value from within the last 10 days is a mistake at the source, not a market move */
const jump = (a, b) => b > 0 && Math.abs(a / b - 1) > 0.15;
const recent = d => d && (Date.parse(today) - Date.parse(d)) / 864e5 <= 10;

const FX = { INR: [1.4, 1.8], USD: [100, 260], AED: [27, 71], QAR: [27, 72], SAR: [26, 70], MYR: [18, 80], KWD: [300, 900], OMR: [250, 690], BHD: [250, 700],
  EUR: [100, 320], GBP: [120, 380], AUD: [55, 220], JPY: [0.5, 2.5], KRW: [0.05, 0.3], CNY: [12, 45], SGD: [70, 230] };
let bad = 0;
try {
  const from = NPT(new Date(Date.now() - 6 * 864e5));
  const j = await get(`https://www.nrb.org.np/api/forex/v1/rates?page=1&per_page=10&from=${from}&to=${today}`, "json");
  const day = j.data.payload.filter(p => p.date <= today && p.rates.length).sort((a, b) => a.date < b.date ? 1 : -1)[0];
  const r = {};
  for (const x of day.rates) { const c = x.currency.iso3; if (FX[c]) r[c] = +(parseFloat(x.buy) / x.currency.unit).toFixed(6); }
  for (const c in FX) if (!within(r[c], ...FX[c])) throw new Error("NRB " + c + " = " + r[c]);
  if (out.fx && recent(out.fx.date) && jump(r.USD, out.fx.r.USD)) throw new Error("NRB USD jumped: " + out.fx.r.USD + " → " + r.USD);
  if (!out.fx || day.date >= out.fx.date) out.fx = { date: day.date, r };
} catch (e) { bad++; console.log("::warning::" + e.message); }
try {
  const x = await get("https://www.pricenepal.com/?feed=gold-rate", "text");
  const item = (x.match(/<item>[\s\S]*?<\/item>/) || [""])[0];
  const txt = item.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]+>/g, " ").replace(/&[#\w]+;/g, " ").replace(/\s+/g, " ");
  if (process.env.SHOW) console.log("ITEM:", txt.slice(0, 700));
  const num = re => { const m = txt.match(re); return m ? parseFloat(m[1].replace(/,/g, "")) : NaN; };
  const gold = num(/gold[^.]*?(?:Rs\.?|NPR|रु\.?)\s*([\d,]+)\s*(?:per|\/|a)?\s*tola/i), silver = num(/silver[^.]*?(?:Rs\.?|NPR|रु\.?)\s*([\d,]+)\s*(?:per|\/|a)?\s*tola/i);
  const pub = (item.match(/<pubDate>([^<]+)/) || [])[1], date = NPT(new Date(pub));
  if (!within(gold, 80000, 900000) || !within(silver, 800, 30000)) throw new Error("gold " + gold + ", silver " + silver);
  if (!/^20\d\d-/.test(date) || date > today) throw new Error("gold date " + date);
  if (out.metal && recent(out.metal.date) && (jump(gold, out.metal.gold) || jump(silver, out.metal.silver))) throw new Error("gold/silver jumped: " + JSON.stringify(out.metal) + " → " + gold + "/" + silver);
  /* the feed opens each day with yesterday's price under today's date; until the new rate is out (about 11:00 Nepal) an unchanged price keeps its own date */
  const early = new Date().getUTCHours() * 60 + new Date().getUTCMinutes() < 315, same = out.metal && gold === out.metal.gold && silver === out.metal.silver;
  if (date === today && early && same) console.log("gold/silver: no new rate yet today, keeping " + out.metal.date);
  else if (!out.metal || date >= out.metal.date) out.metal = { date, gold, silver };
} catch (e) { bad++; console.log("::warning::" + e.message); }
writeFileSync(file, JSON.stringify(out) + "\n");
console.log(JSON.stringify(out));
if (bad === 2) process.exit(1);   /* both sources down: a red run, so it gets noticed */
