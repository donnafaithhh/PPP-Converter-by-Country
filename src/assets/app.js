const $ = (id) => document.getElementById(id);
// Relative paths, so this works on Live Server and on GitHub Pages
const CSV_URL = "data/output/ppp_all_countries.csv";
const API_URL = "https://api.worldbank.org/v2/country/all/indicator/PA.NUS.PPP" +
  "?format=json&per_page=20000&date=2015:2040";

let data = {};  // code -> { name, years: { 2026: { ppp, type } } }

// Splits one CSV line, keeping commas inside quotes ("Congo, Dem. Rep.")
function splitLine(line) {
  return line.match(/("([^"]|"")*"|[^,]*)(,|$)/g)
    .map((cell) => cell.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"'));
}

async function loadCsv() {
  const response = await fetch(CSV_URL, { cache: "no-store" });
  if (!response.ok) throw new Error("ppp_all_countries.csv was not found");
  data = {};
  for (const line of (await response.text()).trim().split(/\r?\n/).slice(1)) {
    const [code, name, year, ppp, type] = splitLine(line);
    data[code] ??= { name, years: {} };
    data[code].years[year] = { ppp: Number(ppp), type };
  }
  fillMenus();
  convert();
}

function fillSelect(select, options, fallback) {
  const previous = select.value;
  select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
  const values = options.map(([value]) => String(value));
  select.value = values.includes(previous) ? previous : fallback;
}

function fillMenus() {
  const countries = Object.entries(data)
    .map(([code, country]) => [code, country.name])
    .sort((a, b) => a[1].localeCompare(b[1]));
  fillSelect($("from"), countries, "USA");
  fillSelect($("to"), countries, "PHL");

  const years = [...new Set(Object.values(data).flatMap((c) => Object.keys(c.years)))]
    .sort((a, b) => b - a);
  const now = String(new Date().getFullYear());
  fillSelect($("year"), years.map((y) => [y, y]), years.includes(now) ? now : years[0]);
}

function convert() {
  const from = data[$("from").value];
  const to = data[$("to").value];
  const year = $("year").value;
  const amount = $("amount").valueAsNumber;
  if (!from || !to) return;

  const a = from.years[year];
  const b = to.years[year];
  if (!(amount >= 0)) {
    $("result").textContent = "Enter an amount.";
  } else if (!a || !b) {
    $("result").textContent = `No data for ${(a ? to : from).name} in ${year}.`;
  } else {
    const value = (amount * b.ppp) / a.ppp;
    const note = a.type === "forecast" || b.type === "forecast" ? " (forecast)" : "";
    const show = (n) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
    $("result").textContent =
      `${show(amount)} in ${from.name} has about the same buying power as ` +
      `${show(value)} in ${to.name}'s currency, ${year}${note}.`;
  }
}

// Replaces saved values with the World Bank's current actual figures
async function loadLatest() {
  const response = await fetch(API_URL);
  if (!response.ok) throw new Error(`World Bank returned ${response.status}`);
  const rows = (await response.json())[1];
  if (!rows) throw new Error("World Bank sent no data");
  for (const row of rows) {
    const country = data[row.countryiso3code];  // skips regions and groups
    if (country && row.value > 0) {
      country.years[row.date] = { ppp: row.value, type: "actual" };
    }
  }
  fillMenus();
  convert();
}

async function start() {
  try {
    await loadCsv();
  } catch (error) {
    $("status").textContent = `Could not load the data. (${error.message})`;
    return;
  }
  $("status").textContent = "Getting the latest World Bank data...";
  try {
    await loadLatest();
    $("status").textContent = "Showing the latest World Bank figures and saved forecasts.";
  } catch (error) {
    $("status").textContent = `Showing saved data. (${error.message})`;
  }
}

$("form").addEventListener("input", convert);
$("form").addEventListener("submit", (event) => event.preventDefault());
start();