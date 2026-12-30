import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
import torch
from torch import nn

# ---- settings you may want to change ----------------------------------------
HORIZON = 3        # years to forecast
WINDOW = 8         # past yearly changes the LSTM sees
DRIFT_YEARS = 5    # years averaged for the "recent trend"
MIN_YEARS = 12     # fewer observations than this: country is skipped
MAX_STALE = 2      # last value older than this many years: country is skipped
CLIP = 0.5         # cap on a yearly log change (tames hyperinflation)
SCALE = 0.1
HIDDEN, EPOCHS, SEEDS, BATCH = 24, 40, 5, 128


# ---- data -------------------------------------------------------------------
def load(path):
    """Return {code: Series(year -> ppp)} and {code: name}. Aggregates are dropped."""
    book = pd.ExcelFile(path)
    top = pd.read_excel(book, "Data", header=None, nrows=10)
    header = next(i for i, row in top.iterrows() if "Country Code" in row.values)
    raw = pd.read_excel(book, "Data", header=header)
    meta = pd.read_excel(book, "Metadata - Countries")
    years = [c for c in raw.columns if str(c).strip()[:4].isdigit()]
    # regions and income groups have no "Region" value
    countries = set(meta.loc[meta["Region"].notna(), "Country Code"])
    series, names = {}, {}
    for _, row in raw.iterrows():
        code = row["Country Code"]
        if code not in countries:
            continue
        s = pd.to_numeric(row[years], errors="coerce")
        s.index = [int(str(y)[:4]) for y in years]
        s = s[s > 0].astype(float)
        if len(s):
            s = s.reindex(range(s.index.min(), s.index.max() + 1))
            # keep only the latest unbroken run of years
            gaps = s[s.isna()].index
            if len(gaps):
                s = s.loc[gaps.max() + 1:]
            series[code], names[code] = s, row["Country Name"]
    if not series:
        raise ValueError("No country data found. Is this the PA.NUS.PPP file?")
    return series, names


def eligible(series, last_year):
    return {c: s for c, s in series.items()
            if len(s) >= MIN_YEARS and s.index.max() >= last_year - MAX_STALE}


def changes(s):
    return np.clip(np.diff(np.log(s.values)), -CLIP, CLIP)


# ---- model ------------------------------------------------------------------
def window_input(g):
    """Last WINDOW changes as (WINDOW, 2): scaled value and a 'real data' flag."""
    x = np.zeros((WINDOW, 2), dtype=np.float32)
    tail = g[-WINDOW:]
    x[-len(tail):, 0] = tail / SCALE
    x[-len(tail):, 1] = 1
    return x


def anchor(g, variant):
    """'trend' variants predict the deviation from the recent trend."""
    return g[-DRIFT_YEARS:].mean() if variant == "trend" else 0.0


class Net(nn.Module):
    def __init__(self):
        super().__init__()
        self.lstm = nn.LSTM(2, HIDDEN, batch_first=True)
        self.head = nn.Linear(HIDDEN, 1)

    def forward(self, x):
        return self.head(self.lstm(x)[0][:, -1]).squeeze(-1)


def fit(series_list, variant, seeds=SEEDS, epochs=EPOCHS):
    X, y = [], []
    for s in series_list:
        g = changes(s)
        for t in range(3, len(g)):
            X.append(window_input(g[:t]))
            y.append((g[t] - anchor(g[:t], variant)) / SCALE)
    X = torch.tensor(np.array(X))
    y = torch.tensor(np.array(y, dtype=np.float32))
    models = []
    for seed in range(seeds):
        torch.manual_seed(seed)
        net = Net()
        opt = torch.optim.Adam(net.parameters(), lr=0.005, weight_decay=1e-3)
        for _ in range(epochs):
            for idx in torch.randperm(len(X)).split(BATCH):
                loss = nn.functional.huber_loss(net(X[idx]), y[idx], delta=0.5)
                opt.zero_grad()
                loss.backward()
                opt.step()
        models.append(net.eval())
    return models


def forecast(models, s, steps, variant):
    """Recursive forecast; returns log(PPP) for the next `steps` years."""
    g = list(changes(s))
    if not any(g):  # the reference currency (USA) is 1 by definition
        return np.full(steps, np.log(s.values[-1]))
    level, out = np.log(s.values[-1]), []
    for _ in range(steps):
        arr = np.array(g)
        x = torch.tensor(window_input(arr))[None]
        with torch.no_grad():
            pred = np.mean([m(x).item() for m in models]) * SCALE
        step = float(np.clip(pred + anchor(arr, variant), -CLIP, CLIP))
        g.append(step)
        level += step
        out.append(level)
    return np.array(out)


# ---- backtest ---------------------------------------------------------------
def backtest(series, last_year, per_country=False):
    """Hide HORIZON years, forecast them, compare. Repeated on three periods."""
    rows = []
    for origin in [last_year - HORIZON * k for k in (3, 2, 1)]:
        train = {c: s.loc[:origin] for c, s in series.items()}
        train = {c: s for c, s in train.items()
                 if len(s) >= MIN_YEARS and s.index.max() == origin}
        print(f"  backtest: train up to {origin}, test {origin + 1}-{origin + HORIZON} "
              f"({len(train)} countries)")
        shared = {v: fit(train.values(), v) for v in ("plain", "trend")}
        for code, past in train.items():
            future = series[code].loc[origin + 1:origin + HORIZON]
            if len(future) == 0:
                continue
            h = np.arange(len(future))
            last = np.log(past.values[-1])
            preds = {
                "no_change": np.full(len(future), last),
                "recent_trend": last + changes(past)[-DRIFT_YEARS:].mean() * (h + 1),
                "lstm_plain": forecast(shared["plain"], past, len(future), "plain"),
                "lstm_trend": forecast(shared["trend"], past, len(future), "trend"),
            }
            if per_country:
                own = fit([past], "trend", seeds=1)
                preds["lstm_per_country"] = forecast(own, past, len(future), "trend")
            vol = changes(past)[-10:].std() + 0.01
            for name, p in preds.items():
                for i, actual in enumerate(future.values):
                    error = np.log(actual) - p[i]
                    rows.append((origin, code, name, i + 1, error, error / vol,
                                 abs(np.exp(p[i]) / actual - 1) * 100))
    return pd.DataFrame(rows, columns=["origin", "code", "model", "horizon",
                                       "error", "z", "ape"])


def summarise(results):
    g = results.groupby("model")["ape"]
    table = pd.DataFrame({
        "median_error_%": g.median(),
        "mean_error_%": g.mean(),
        "within_10%_of_actual": g.apply(lambda a: (a <= 10).mean() * 100),
    })
    return table.sort_values("median_error_%").round(2)


# ---- commands ---------------------------------------------------------------
def write_forecasts(bundle, series, names, out):
    last_year = max(s.index.max() for s in series.values())
    good = eligible(series, last_year)
    models = []
    for state in bundle["states"]:
        net = Net()
        net.load_state_dict(state)
        models.append(net.eval())
    rows = []
    for code, s in series.items():
        for year, value in s.items():
            rows.append((code, names[code], year, value, "actual", None, None))
        if code not in good:
            continue
        end = s.index.max()
        steps = last_year + HORIZON - end
        logs = forecast(models, s, steps, bundle["variant"])
        vol = changes(s)[-10:].std() + 0.01 if changes(s).any() else 0.0
        for i, level in enumerate(logs):
            low, high = bundle["range_z"][str(min(i + 1, HORIZON))]
            rows.append((code, names[code], end + i + 1, np.exp(level), "forecast",
                         np.exp(level + low * vol), np.exp(level + high * vol)))
    table = pd.DataFrame(rows, columns=["country_code", "country_name", "year",
                                        "ppp", "type", "low_80", "high_80"])
    (out / "countries").mkdir(parents=True, exist_ok=True)
    table.to_csv(out / "ppp_all_countries.csv", index=False, float_format="%.8g")
    for old in (out / "countries").glob("*.csv"):
        old.unlink()
    for code, part in table.groupby("country_code"):
        part.to_csv(out / "countries" / f"{code}.csv", index=False, float_format="%.8g")
    skipped = pd.DataFrame(
        [(c, names[c], len(s), s.index.max()) for c, s in series.items() if c not in good],
        columns=["country_code", "country_name", "years_of_data", "last_year"])
    skipped.to_csv(out / "not_forecast.csv", index=False)
    print(f"Forecast {len(good)} countries to {last_year + HORIZON}; "
          f"{len(skipped)} skipped (see not_forecast.csv). Output: {out}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("command", nargs="?", default="train",
                    choices=["train", "predict"])
    here = Path(__file__).resolve().parent  # paths work from any folder
    ap.add_argument("--data", default=here / "PA.NUS.PPP.xls")
    ap.add_argument("--out", default=here / "output")
    ap.add_argument("--per-country", action="store_true")
    args = ap.parse_args()
    torch.set_num_threads(1)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    series, names = load(args.data)
    model_path = out / "ppp_lstm.pt"

    if args.command == "train":
        last_year = max(s.index.max() for s in series.values())
        results = backtest(series, last_year, args.per_country)
        table = summarise(results)
        table.to_csv(out / "backtest.csv")
        print(table.to_string())
        # use whichever shared LSTM did better in the backtest
        best = min(("lstm_plain", "lstm_trend"),
                   key=lambda m: table.loc[m, "median_error_%"])
        variant = best.split("_")[1]
        chosen = results[results.model == best]
        range_z = {str(h): [float(q) for q in part.z.quantile([0.1, 0.9])]
                   for h, part in chosen.groupby("horizon")}
        models = fit(eligible(series, last_year).values(), variant)
        torch.save({"variant": variant, "range_z": range_z,
                    "states": [m.state_dict() for m in models]}, model_path)
        (out / "model_info.json").write_text(json.dumps(
            {"model": best, "data_up_to": int(last_year),
             "backtest": table.to_dict(orient="index")}, indent=2))
        print(f"Saved {best} to {model_path}")

    bundle = torch.load(model_path, weights_only=True)
    write_forecasts(bundle, series, names, out)


if __name__ == "__main__":
    main()