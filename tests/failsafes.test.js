const test = require("node:test");
const assert = require("node:assert");
const { convert, loadData } = require("../src/assets/failsafes.js");

// Made-up values for testing only.
const data = {
  USA: { 2024: 1 },
  PHL: { 2023: 19, 2024: 20 },
  NEW: { 2025: 5 },
  BAD: { 2024: 0 },
};
const run = (over) => convert({ amount: "100", from: "USA", to: "PHL", year: 2024, ...over }, data);

// 5 edge cases
test("edge 1: zero amount", () => assert.equal(run({ amount: "0" }).value, 0));
test("edge 2: exactly the maximum", () => assert.ok(run({ amount: "1,000,000,000,000" }).ok));
test("edge 3: very small decimal", () => assert.ok(run({ amount: "0.01" }).value > 0));
test("edge 4: same country", () => {
  const r = run({ to: "USA" });
  assert.equal(r.value, 100);
  assert.equal(r.warnings.length, 1);
});
test("edge 5: missing year falls back with a warning", () => {
  const r = run({ year: 2026 });
  assert.equal(r.value, 2000);
  assert.match(r.warnings.join(" "), /2024/);
});

// 10 error cases
const errors = [
  ["empty amount", { amount: "  " }, "amount"],
  ["letters", { amount: "abc" }, "amount"],
  ["negative", { amount: "-5" }, "amount"],
  ["over the maximum", { amount: "1000000000001" }, "amount"],
  ["misplaced comma", { amount: "1,00" }, "amount"],
  ["no source country", { from: "" }, "from"],
  ["unknown target country", { to: "XXX" }, "to"],
  ["no data for year or earlier", { to: "NEW" }, "to"],
  ["zero PPP value in data", { to: "BAD" }, "to"],
];
errors.forEach(([name, input, field], i) =>
  test(`error ${i + 1}: ${name}`, () => {
    const r = run(input);
    assert.equal(r.ok, false);
    assert.equal(r.field, field);
  }));

test("error 10: data fails to load", async () => {
  const r = await loadData("x.json", async () => { throw new Error("offline"); });
  assert.equal(r.ok, false);
  assert.equal(r.field, "data");
});

const { parseAmount } = require("../src/assets/failsafes.js");

test("calculations", () => {
  for (const [input, value] of [["=12*6000", 72000], ["12 * 6,000", 72000], ["=(100+50)*2", 300],
    ["=1000/4-50", 200], ["=2+3*4", 14]]) {
    assert.equal(parseAmount(input).value, value, input);
  }
});

test("bad calculations", () => {
  for (const input of ["=", "=12*", "=(1+2", "=1/0", "=0/0", "=5-10", "=alert(1)", "=1,00+1", "=2**3"]) {
    assert.equal(parseAmount(input).ok, false, input);
  }
});