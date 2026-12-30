const $ = (id) => document.getElementById(id);
const CSV_URL = "../../data/output/ppp_all_countries.csv";
const API = "https://api.worldbank.org/v2/country/all/indicator/";

const CARDS = ["HKG", "SGP", "MYS", "CHN"];
const NEIGHBORS = [...CARDS, "PHL", "VNM", "THA", "IDN", "BRN", "KHM", "LAO", "JPN", "KOR", "MAC"];
// Official rates here can be far from real ones, or prices are badly distorted
const UNRELIABLE = ["AFG", "CUB", "IRN", "LBN", "MMR", "PRK", "SDN", "SSD", "SYR", "VEN", "YEM", "ZWE"];

// country code:currency code
const CURRENCY = Object.fromEntries((
  "ABW:AWG AFG:AFN AGO:AOA ALB:ALL AND:EUR ARE:AED ARG:ARS ARM:AMD ASM:USD ATG:XCD AUS:AUD AUT:EUR " +
  "AZE:AZN BDI:BIF BEL:EUR BEN:XOF BFA:XOF BGD:BDT BGR:EUR BHR:BHD BHS:BSD BIH:BAM BLR:BYN BLZ:BZD " +
  "BMU:BMD BOL:BOB BRA:BRL BRB:BBD BRN:BND BTN:BTN BWA:BWP CAF:XAF CAN:CAD CHE:CHF CHL:CLP CHN:CNY " +
  "CIV:XOF CMR:XAF COD:CDF COG:XAF COL:COP COM:KMF CPV:CVE CRI:CRC CUW:XCG CYM:KYD CYP:EUR CZE:CZK " +
  "DEU:EUR DJI:DJF DMA:XCD DNK:DKK DOM:DOP DZA:DZD ECU:USD EGY:EGP ESP:EUR EST:EUR ETH:ETB FIN:EUR " +
  "FJI:FJD FRA:EUR FSM:USD GAB:XAF GBR:GBP GEO:GEL GHA:GHS GIN:GNF GMB:GMD GNB:XOF GNQ:XAF GRC:EUR " +
  "GRD:XCD GTM:GTQ GUY:GYD HKG:HKD HND:HNL HRV:EUR HTI:HTG HUN:HUF IDN:IDR IND:INR IRL:EUR IRN:IRR " +
  "IRQ:IQD ISL:ISK ISR:ILS ITA:EUR JAM:JMD JOR:JOD JPN:JPY KAZ:KZT KEN:KES KGZ:KGS KHM:KHR KIR:AUD " +
  "KNA:XCD KOR:KRW KWT:KWD LAO:LAK LBN:LBP LBR:LRD LBY:LYD LCA:XCD LKA:LKR LSO:LSL LTU:EUR LUX:EUR " +
  "LVA:EUR MAC:MOP MAR:MAD MDA:MDL MDG:MGA MDV:MVR MEX:MXN MHL:USD MKD:MKD MLI:XOF MLT:EUR MMR:MMK " +
  "MNE:EUR MNG:MNT MOZ:MZN MRT:MRU MUS:MUR MWI:MWK MYS:MYR NAM:NAD NER:XOF NGA:NGN NIC:NIO NLD:EUR " +
  "NOR:NOK NPL:NPR NRU:AUD NZL:NZD OMN:OMR PAK:PKR PAN:PAB PER:PEN PHL:PHP PLW:USD PNG:PGK POL:PLN " +
  "PRI:USD PRT:EUR PRY:PYG PSE:ILS QAT:QAR ROU:RON RUS:RUB RWA:RWF SAU:SAR SDN:SDG SEN:XOF SGP:SGD " +
  "SLB:SBD SLE:SLE SLV:USD SMR:EUR SOM:SOS SRB:RSD STP:STN SUR:SRD SVK:EUR SVN:EUR SWE:SEK SWZ:SZL " +
  "SXM:XCG SYC:SCR TCA:USD TCD:XAF TGO:XOF THA:THB TJK:TJS TKM:TMT TLS:USD TON:TOP TTO:TTD TUN:TND " +
  "TUR:TRY TUV:AUD TZA:TZS UGA:UGX UKR:UAH URY:UYU USA:USD UZB:UZS VCT:XCD VNM:VND VUT:VUV WSM:WST " +
  "XKX:EUR ZAF:ZAR ZMB:ZMW"
).split(" ").map((pair) => pair.split(":")));

const currencyNames = new Intl.DisplayNames(["en"], { type: "currency" });
const code = (iso) => CURRENCY[iso] ?? "local currency";
const number = (n) => n.toLocaleString("en", { maximumFractionDigits: n < 100 ? 2 : 0 });

const names = {};
const ppp = {};       // iso -> { year: { value, type } }
let rates = {};       // iso -> { year: value }
let income = {};
let jobless = {};

function splitLine(line) {
  return line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)
    .map((cell) => cell.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"'));
}

async function loadCsv() {
  const response = await fetch(CSV_URL, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error("ppp_all_countries.csv was not found");
  for (const line of (await response.text()).trim().split(/\r?\n/).slice(1)) {
    const [iso, name, year, value, type] = splitLine(line);
    if (!iso || !name || !(Number(value) > 0)) continue;  // skips broken rows
    names[iso] = name;
    (ppp[iso] ??= {})[year] = { value: Number(value), type };
  }
  if (!Object.keys(names).length) throw new Error("the data file has no usable rows");
}

async function loadIndicator(id) {
  const response = await fetch(`${API}${id}?format=json&per_page=20000&date=2018:2040`, { signal: AbortSignal.timeout(20000) });
  const rows = response.ok ? (await response.json())[1] : null;
  if (!rows) throw new Error(`no data for ${id}`);
  const result = {};
  for (const row of rows) {
    const iso = row.countryiso3code;
    if (names[iso] && row.value > 0) (result[iso] ??= {})[row.date] = row.value;
  }
  return result;
}

// Newest { year, value } in a {year: value} object
function latest(series = {}) {
  const year = Object.keys(series).sort().pop();
  return year ? { year: Number(year), value: series[year] } : null;
}

// PPP divided by the exchange rate, using the newest actual year that has both
function priceLevel(iso) {
  const years = Object.keys(rates[iso] ?? {}).sort().reverse();
  const year = years.find((y) => y >= 2022 && ppp[iso]?.[y]?.type === "actual");
  return year ? ppp[iso][year].value / rates[iso][year] : null;
}

// Countries to show in the rankings (never the home country itself)
function others() {
  const pool = $("scope").value === "near" ? NEIGHBORS : Object.keys(names);
  return pool.filter((iso) => names[iso] && iso !== $("home").value);
}

function drawCards() {
  const home = $("home").value;
  const year = String(new Date().getFullYear());
  const parsed = PPPFailsafes.parseAmount($("amount").value);
  const amount = parsed.value;
  $("amount-error").textContent = parsed.ok ? "" : parsed.message;
  $("amount").setAttribute("aria-invalid", String(!parsed.ok));
  const targets = [...CARDS, "PHL", "THA"].filter((iso) => iso !== home && names[iso]).slice(0, 4);

  $("home-name").textContent = names[home];
  document.querySelector(".home-code").textContent = code(home);
  $("cards").replaceChildren(...targets.map((iso) => {
    const from = ppp[home]?.[year];
    const to = ppp[iso]?.[year];
    const card = document.createElement("div");
    card.className = "card";
    const big = document.createElement("strong");
    big.textContent = parsed.ok && from && to ? `${number((amount * to.value) / from.value)} ${code(iso)}` : parsed.ok ? "No data" : "-";
    const small = document.createElement("span");
    const forecast = from?.type === "forecast" || to?.type === "forecast";
    small.textContent = `${parsed.ok ? `${number(amount)} ${code(home)} in ` : ""}${names[iso]} ` +
      `(PPP adjusted, ${year}${forecast ? " forecast" : ""})`;
    card.append(big, small);
    return card;
  }));
}

function drawBars(box, rows, format) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  box.replaceChildren(...rows.map(({ iso, value, style }) => {
    const row = document.createElement("div");
    row.className = `bar-row ${style}`;
    const label = document.createElement("span");
    label.textContent = names[iso];
    const track = document.createElement("div");
    const fill = document.createElement("i");
    fill.style.width = `${(value / max) * 100}%`;
    track.append(fill);
    const figure = document.createElement("b");
    figure.textContent = format(value);
    row.append(label, track, figure);
    return row;
  }));
  if (!rows.length) box.textContent = "No data available.";
}

function drawPrices() {
  const home = priceLevel($("home").value);
  const list = home
    ? others().map((iso) => ({ iso, level: priceLevel(iso) }))
        .filter((r) => r.level && !UNRELIABLE.includes(r.iso))
    : [];

  // Vacation: 2 means your money buys twice as much as at home
  const vacation = list
    .map((r) => ({ iso: r.iso, value: home / r.level, style: home > r.level ? "good" : "bad" }))
    .sort((a, b) => b.value - a.value).slice(0, 10);
  drawBars($("vacation"), vacation, (v) => `${v.toFixed(2)}x`);

  const prices = list
    .map((r) => ({ iso: r.iso, value: (r.level / home) * 100, style: r.level < home ? "good" : "bad" }))
    .sort((a, b) => a.value - b.value);
  // With all countries, show the 6 cheapest and 6 most expensive
  drawBars($("prices"), prices.length > 14 ? [...prices.slice(0, 6), ...prices.slice(-6)] : prices,
    (v) => v.toFixed(0));
}

function drawMigration() {
  const home = $("home").value;
  const all = Object.keys(names)
    .map((iso) => ({ iso, gdp: latest(income[iso])?.value, out: latest(jobless[iso])?.value }))
    .filter((r) => r.gdp && r.out !== undefined);
  // Share of countries that this value beats (0 to 100)
  const rank = (value, values) => (values.filter((v) => v < value).length / (values.length - 1)) * 100;
  const gdps = all.map((r) => r.gdp);
  const outs = all.map((r) => -r.out);
  const homeGdp = latest(income[home])?.value;
  const pool = others();

  const top = all.filter((r) => pool.includes(r.iso))
    .map((r) => ({ ...r, score: 0.7 * rank(r.gdp, gdps) + 0.3 * rank(-r.out, outs) }))
    .sort((a, b) => b.score - a.score).slice(0, 10);

  $("migrate").replaceChildren(...top.map((r) => {
    const tr = document.createElement("tr");
    const cells = [names[r.iso], homeGdp ? `${(r.gdp / homeGdp).toFixed(1)}x` : "-",
      `${r.out.toFixed(1)}%`, r.score.toFixed(0)];
    for (const text of cells) tr.insertCell().textContent = text;
    return tr;
  }));
  if (!top.length) {
    $("migrate").innerHTML = '<tr><td colspan="4">No data available.</td></tr>';
  }
}

function drawTrend() {
  const home = $("home").value;
  const iso = $("trend-country").value;
  const points = Object.keys(ppp[iso] ?? {}).sort()
    .filter((y) => y >= 2005 && ppp[home]?.[y])
    .map((y) => ({
      year: Number(y),
      value: ppp[iso][y].value / ppp[home][y].value,
      forecast: ppp[iso][y].type === "forecast" || ppp[home][y].type === "forecast",
    }));
  $("trend-caption").textContent =
    `${code(iso)} with the same buying power as 1 ${code(home)}`;
  if (points.length < 2) {
    $("trend").innerHTML = '<text x="20" y="40">Not enough data.</text>';
    return;
  }

  const values = points.map((p) => p.value);
  const low = Math.min(...values) * 0.95;
  const high = Math.max(...values) * 1.05;
  const first = points[0].year;
  const last = points[points.length - 1].year;
  const x = (year) => 60 + ((year - first) / (last - first)) * 440;
  const y = (value) => 225 - ((value - low) / (high - low || 1)) * 205;
  const line = (list, style) =>
    `<polyline class="${style}" points="${list.map((p) => `${x(p.year)},${y(p.value)}`).join(" ")}"/>`;

  const actual = points.filter((p) => !p.forecast);
  const future = [...actual.slice(-1), ...points.filter((p) => p.forecast)];
  const grid = [low, (low + high) / 2, high].map((v) =>
    `<line x1="60" x2="500" y1="${y(v)}" y2="${y(v)}"/>` +
    `<text x="54" y="${y(v) + 4}" text-anchor="end">${v.toPrecision(3)}</text>`).join("");
  const years = [first, Math.round((first + last) / 2), last].map((v) =>
    `<text x="${x(v)}" y="248" text-anchor="middle">${v}</text>`).join("");
  $("trend").innerHTML = grid + years + line(actual, "") + line(future, "forecast");
}

function drawAll() {
  if (!Object.keys(names).length) return;  // still loading or failed to load
  drawCards();
  drawPrices();
  drawMigration();
  drawTrend();
}

function fillMenus() {
  const sorted = Object.keys(names).sort((a, b) => names[a].localeCompare(names[b]));
  $("home").replaceChildren(...sorted.map((iso) => {
    const money = CURRENCY[iso] ? ` (${currencyNames.of(CURRENCY[iso])})` : "";
    return new Option(names[iso] + money, iso);
  }));
  $("trend-country").replaceChildren(...sorted.map((iso) => new Option(names[iso], iso)));
  $("home").value = "PHL";
  $("trend-country").value = "SGP";
}

async function start() {
  try {
    await loadCsv();
  } catch (error) {
    $("status").textContent = `Could not load the data. (${error.message})`;
    return;
  }
  fillMenus();
  drawAll();
  $("status").textContent = "Getting World Bank data...";

  // Each request can fail on its own without breaking the others
  const results = await Promise.allSettled(
    ["PA.NUS.PPP", "PA.NUS.FCRF", "NY.GDP.PCAP.PP.CD", "SL.UEM.TOTL.ZS"].map(loadIndicator));
  const [live, fx, gdp, uem] = results.map((r) => (r.status === "fulfilled" ? r.value : {}));
  for (const [iso, years] of Object.entries(live)) {
    for (const [year, value] of Object.entries(years)) ppp[iso][year] = { value, type: "actual" };
  }
  [rates, income, jobless] = [fx, gdp, uem];
  drawAll();
  $("status").textContent = results.every((r) => r.status === "fulfilled")
    ? "Data is up to date."
    : "Some World Bank data could not be loaded.";
}

for (const id of ["amount", "home", "scope"]) $(id).addEventListener("input", drawAll);
$("trend-country").addEventListener("input", drawTrend);
start();