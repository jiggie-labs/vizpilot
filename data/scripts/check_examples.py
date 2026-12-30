"""Check data/datasets and data/examples against each other, including the numbers the mock assistant states.

Usage: python3 -I data/scripts/check_examples.py
"""
import csv
import json
import statistics as st
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHARTS = set("bar grouped_bar stacked_bar lollipop line multi_line area stacked_area pie donut histogram box strip "
             "scatter bubble heatmap treemap sunburst radar treelike lifeflow".split())
errors = []


def check(ok, message):
    if not ok:
        errors.append(message)


# ---------- Datasets ----------
data, ids = {}, set()
for d in json.loads((ROOT / "datasets/index.json").read_text(encoding="utf-8")):
    path = ROOT / "datasets" / d["file"]
    with open(path, encoding="utf-8", newline="") as f:
        table = list(csv.reader(f))
    header, rows = table[0], table[1:]
    check(set(d) == {"id", "file", "name", "description", "source", "license"}, f"{d['id']}: wrong keys")
    check(d["id"] == "ds-" + path.stem, f"{d['id']}: id does not match file")
    check(len(set(header)) == len(header) <= 20, f"{d['file']}: bad header")
    check(100 <= len(rows) <= 5000, f"{d['file']}: {len(rows)} rows")
    check(path.stat().st_size < 1_000_000, f"{d['file']}: too big")
    check(all(len(r) == len(header) for r in rows), f"{d['file']}: ragged rows")
    data[d["id"]] = [dict(zip(header, r)) for r in rows]
    ids.add(d["id"])
    print(f"dataset {d['file']}: {len(rows)} rows, {len(header)} columns")


# ---------- Examples: structure, columns, filter values, node paths ----------
def same(cell, value):
    if isinstance(value, (int, float)):
        return cell != "" and float(cell) == value
    return cell == value


for path in sorted((ROOT / "examples").glob("*.json")):
    ex = json.loads(path.read_text(encoding="utf-8"))
    name = path.stem
    check(ex["id"] == "ex-" + name, f"{name}: id")
    check(ex["datasetId"] in ids, f"{name}: unknown dataset")
    check(ex["chartType"] in CHARTS, f"{name}: unknown chart")
    check(4 <= len(ex["steps"]) <= 7, f"{name}: {len(ex['steps'])} entries")
    rows = data[ex["datasetId"]]
    columns = set(rows[0])
    levels = []
    for n, step in enumerate(ex["steps"]):
        where = f"{name} entry {n}"
        check(step["by"] in ("user", "agent"), f"{where}: by")
        if step["by"] == "agent":
            check(bool(step.get("user")) and bool(step.get("assistant")), f"{where}: missing text")
        else:
            check(bool(step["actions"]), f"{where}: empty user step")
        for a in step["actions"]:
            named = [a.get("column"), a.get("filter", {}).get("column"), *a.get("columns", [])]
            for c in filter(None, named):
                check(c in columns, f"{where}: no column {c!r}")
            t = a["type"]
            if t == "set_chart_type":
                check(a["chartType"] in CHARTS, f"{where}: chart type")
            elif t == "add_filter":
                f = a["filter"]
                values = f["value"] if isinstance(f["value"], list) else [f["value"]]
                if f["op"] == "between":
                    check(any(values[0] <= r[f["column"]] <= values[1] for r in rows), f"{where}: empty range")
                else:
                    for v in values:
                        check(any(same(r[f["column"]], v) for r in rows), f"{where}: no value {v!r}")
            elif t == "set_levels":
                levels = list(a["columns"])
            elif t == "add_level":
                levels.append(a["column"])
            elif t == "remove_level":
                check(a["column"] in levels, f"{where}: level not present")
                levels.remove(a["column"])
            elif t == "move_level":
                check(a["column"] in levels, f"{where}: level not present")
                levels.remove(a["column"])
                levels.insert(a["index"], a["column"])
            elif t == "toggle_node":
                parts = a["path"].split(" / ")
                check(any(all(r[c] == v for c, v in zip(levels, parts)) for r in rows), f"{where}: no node {a['path']}")
    print(f"example {name}: {len(ex['steps'])} entries")


# ---------- Claims in the assistant replies ----------
def where(rows, **kv):
    return [r for r in rows if all(r[k.replace("_", " ")] == v for k, v in kv.items())]


def total(rows, column):
    return sum(float(r[column]) for r in rows if r[column] != "")


# Governments
w = data["ds-world-countries"]
check(len(w) == 196, "196 countries")
for continent, size, expected in [
    ("Africa", 54, {"Presidential republic": 36}),
    ("South America", 12, {"Presidential republic": 11}),
    ("Europe", 46, {"Parliamentary republic": 25, "Semi-presidential republic": 6}),
    ("Oceania", 14, {"Constitutional monarchy": 6}),
    ("Asia", 47, {"Presidential republic": 11, "Parliamentary republic": 10}),
    ("North America", 23, {"Constitutional monarchy": 9, "Presidential republic": 9}),
]:
    rows = where(w, Continent=continent)
    forms = Counter(r["Government Form"] for r in rows)
    check(len(rows) == size, f"{continent} size {len(rows)}")
    for form, n in expected.items():
        check(forms[form] == n, f"{continent} {form} {forms[form]}")
    first = next(iter(expected))
    check(forms[first] == max(forms.values()), f"{continent}: {first} is not the largest")


def people(continent, form):
    return total(where(w, Continent=continent, Government_Form=form), "Population")


check(round(people("Asia", "Parliamentary republic") / 1e9, 2) == 1.96, "Asia parliamentary")
check(round(people("Asia", "One-party state") / 1e9, 2) == 1.55, "Asia one-party")
check(round(people("Asia", "Presidential republic") / 1e9, 2) == 0.64, "Asia presidential")
check(round(people("Europe", "Parliamentary republic") / 1e6) == 279, "Europe parliamentary")
check(round(people("Europe", "Semi-presidential republic") / 1e6) == 275, "Europe semi-presidential")

# Jobs
o = data["ds-us-occupations"]
jobs, mid, top = Counter(), Counter(), Counter()
for r in o:
    n = int(r["Employment"] or 0)
    jobs[r["Major Group"]] += n
    mid[r["Major Group"]] += n if r["Pay Band"] == "$40k to $60k" else 0
    top[r["Major Group"]] += n if r["Pay Band"] == "$90k and over" else 0
office = "Office and Administrative Support"
check(jobs.most_common(1)[0][0] == office and round(jobs[office] / 1e6, 1) == 18.2, "office total")
check(round(mid[office] / 1e6, 1) == 14.1, "office mid band")
leaders = [(g, round(n / 1e6, 2)) for g, n in top.most_common(4)]
check(leaders == [("Management", 9.95), ("Healthcare Practitioners and Technical", 6.06),
                  ("Computer and Mathematical", 4.34), ("Business and Financial Operations", 2.71)], f"top band {leaders}")
# The chart shows the ten biggest groups; after filtering, the four named must still lead.

# Unemployment
u = data["ds-us-unemployment-by-industry"]
rate = {(r["Industry"], r["Month"]): float(r["Unemployment Rate (%)"]) for r in u}
for industry, start, end in [("Construction", 8.9, 27.1), ("Manufacturing", 4.6, 12.1), ("Finance", 2.4, 7.5),
                             ("Education and Health", 2.9, 5.6), ("Government", 2.2, 4.0)]:
    check((rate[industry, "2007-01-01"], rate[industry, "2010-02-01"]) == (start, end), f"{industry} rates")
check(max(v for (i, m), v in rate.items() if i == "Construction") == rate["Construction", "2010-02-01"], "peak")
for industry in ("Government", "Education and Health"):
    check(all(rate[industry, m] < rate["Construction", m] for i, m in rate if i == industry), f"{industry} lower")


def monthly(industry, month):
    return round(st.mean(v for (i, m), v in rate.items() if i == industry and m[5:7] == month and m < "2008"), 1)


check((monthly("Construction", "02"), monthly("Construction", "07")) == (11.2, 5.9), "construction seasons")
manufacturing = [monthly("Manufacturing", f"{m:02d}") for m in range(1, 13)]
check((min(manufacturing), max(manufacturing)) == (4.9, 5.5), "manufacturing seasons")

# Gapminder
g = data["ds-gapminder"]
y52, y07 = where(g, Year="1952"), where(g, Year="2007")
check(len(y07) == 142, "142 countries")
check([r["Country"] for r in sorted(y07, key=lambda r: -int(r["Population"]))[:2]] == ["China", "India"], "largest")
for country in ("Gabon", "Botswana"):
    r = where(y07, Country=country)[0]
    check(float(r["GDP Per Capita"]) > 12000 and float(r["Life Expectancy"]) < 60, country)
peers = [float(r["Life Expectancy"]) for r in y07
         if 11000 < float(r["GDP Per Capita"]) < 14000 and r["Continent"] != "Africa"]
check(min(peers) > 60, f"similar incomes elsewhere {peers}")
check(round(st.median(float(r["Life Expectancy"]) for r in y52), 1) == 45.1, "median 1952")
check(round(st.median(float(r["Life Expectancy"]) for r in y07), 1) == 71.9, "median 2007")
low52 = [r for r in y52 if float(r["Life Expectancy"]) < 60]
low07 = [r for r in y07 if float(r["Life Expectancy"]) < 60]
check((len(low52), len(low07), len(where(low07, Continent="Africa"))) == (107, 43, 40), "below 60")

# Cities
c = data["ds-world-cities"]
P = "City Population"
asia = where(c, Continent="Asia")
check(0.63 < total(asia, P) / total(c, P) < 0.69, "Asia about two thirds")
check(0.48 < total(where(asia, Country="China"), P) / total(asia, P) < 0.53, "China about half")


def share(city, country):
    return round(100 * total(where(c, City=city, Country=country), P) / total(where(c, Country=country), P))


check((share("Lima", "Peru"), share("Bogotá", "Colombia"), share("São Paulo", "Brazil")) == (58, 38, 17), "shares")
africa = where(c, Continent="Africa")
by_country = Counter()
for r in africa:
    by_country[r["Country"]] += int(r[P])
check(by_country.most_common(1)[0][0] == "Nigeria", "Nigeria leads")
check(round(100 * by_country["Nigeria"] / total(africa, P)) == 20, "Nigeria share")
big = sorted(africa, key=lambda r: -int(r[P]))[:2]
check([(r["City"], round(int(r[P]) / 1e6, 1)) for r in big] == [("Kinshasa", 16.0), ("Lagos", 15.4)], "Africa cities")

# Penguins
p = [r for r in data["ds-penguins"] if r["Body Mass (g)"]]
heavy = [r for r in p if int(r["Body Mass (g)"]) >= 4500]
check((len(heavy), len(where(heavy, Species="Gentoo"))) == (118, 107), "heavy penguins")


def median(species, **kv):
    return st.median(int(r["Body Mass (g)"]) for r in where(p, Species=species, **kv))


species = ("Adelie", "Chinstrap", "Gentoo")
check([median(s) for s in species] == [3700, 3700, 5000], "medians")
check([median(s, Sex="Female") for s in species] == [3400, 3550, 4700], "female medians")

if errors:
    print("\nFAILED:\n  " + "\n  ".join(errors))
    sys.exit(1)
print("\nAll checks passed.")
