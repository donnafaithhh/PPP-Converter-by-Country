// Failsafes for the PPP converter. No DOM access, so it works with any page.
// Expected data shape: { PHL: { 2023: 19.5, 2024: 20.1 }, USA: { 2024: 1 } }
(function (root) {
  const MAX_AMOUNT = 1e12;
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const fail = (field, message) => ({ ok: false, field, message });

  // Safe calculator for + - * / and parentheses. Returns NaN if invalid.
  // Deliberately avoids eval(), which would run any code typed into the box.
  function calculate(text) {
    const tokens = text.match(/\d[\d,]*(\.\d+)?|\.\d+|\S/g) || [];
    let at = 0;
    function sum() {
      let value = product();
      while (tokens[at] === "+" || tokens[at] === "-") {
        value = tokens[at++] === "+" ? value + product() : value - product();
      }
      return value;
    }
    function product() {
      let value = factor();
      while (tokens[at] === "*" || tokens[at] === "/") {
        value = tokens[at++] === "*" ? value * factor() : value / factor();
      }
      return value;
    }
    function factor() {
      const token = tokens[at++];
      if (token === "-") return -factor();
      if (token === "+") return factor();
      if (token === "(") {
        const value = sum();
        return tokens[at++] === ")" ? value : NaN;
      }
      // Plain digits, or correctly grouped thousands, with optional decimals.
      return /^((\d+|\d{1,3}(,\d{3})+)(\.\d+)?|\.\d+)$/.test(token)
        ? Number(token.replace(/,/g, "")) : NaN;
    }
    const value = sum();
    return at === tokens.length ? value : NaN;
  }

  function parseAmount(raw) {
    const text = String(raw ?? "").trim().replace(/^=/, "").trim();
    if (!text) return fail("amount", "Enter an amount.");
    if (text.length > 100) return fail("amount", "That calculation is too long.");
    const value = calculate(text);
    if (Number.isNaN(value))
      return fail("amount", "Enter a number or a calculation, for example =12*6000.");
    if (!Number.isFinite(value)) return fail("amount", "You cannot divide by zero.");
    if (value < 0) return fail("amount", "Amount cannot be negative.");
    if (value > MAX_AMOUNT) return fail("amount", "Amount is too large (limit: 1 trillion).");
    return { ok: true, value };
  }

  // Latest usable value at or before the requested year.
  function findPPP(series, year) {
    const years = Object.keys(series).map(Number)
      .filter((y) => y <= year && Number.isFinite(series[y]) && series[y] > 0)
      .sort((a, b) => b - a);
    return years.length ? { year: years[0], value: series[years[0]] } : null;
  }

  function convert({ amount, from, to, year }, data) {
    if (!data || !Object.keys(data).length)
      return fail("data", "PPP data is unavailable. Please reload the page.");
    const parsed = parseAmount(amount);
    if (!parsed.ok) return parsed;
    for (const [field, code] of [["from", from], ["to", to]]) {
      if (!code) return fail(field, "Select a country.");
      if (!has(data, code)) return fail(field, "That country is not in the dataset.");
    }
    if (!Number.isInteger(year)) return fail("year", "Select a valid year.");

    const source = findPPP(data[from], year);
    const target = findPPP(data[to], year);
    if (!source) return fail("from", "No PPP data for this country and year.");
    if (!target) return fail("to", "No PPP data for this country and year.");

    const warnings = [];
    if (from === to) warnings.push("Both countries are the same.");
    for (const [code, found] of [[from, source], [to, target]]) {
      const note = `${code}: using ${found.year} data, as ${year} is unavailable.`;
      if (found.year !== year && !warnings.includes(note)) warnings.push(note);
    }
    const value = from === to ? parsed.value : (parsed.value / source.value) * target.value;
    return { ok: true, value, warnings };
  }

  async function loadData(url, fetcher = fetch, timeoutMs = 8000) {
    try {
      const response = await fetcher(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return { ok: true, data: await response.json() };
    } catch {
      return fail("data", "Could not load PPP data. Check your connection and retry.");
    }
  }

  const api = { parseAmount, convert, loadData, MAX_AMOUNT };
  if (typeof module !== "undefined") module.exports = api;
  else root.PPPFailsafes = api;
})(globalThis);