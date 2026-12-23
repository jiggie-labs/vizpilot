"""Rebuild data/datasets/*.csv from raw downloads (see fetch_sources.sh). Standard library only.

Usage: python3 -I build_datasets.py <folder with the downloads>
"""
import csv
import html
import io
import json
import re
import sys
import tarfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

SRC = Path(sys.argv[1])
OUT = Path(__file__).resolve().parent.parent / "datasets"


def write(name, header, rows):
    with open(OUT / name, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)
    print(f"{name}: {len(rows)} rows, {len(header)} columns")


def read_csv(name, **kw):
    with open(SRC / name, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f, **kw))


# ---------- World countries and cities (CIA World Factbook + GeoNames) ----------

NOT_COUNTRIES = {"ee", "wi", "ay"}  # European Union, Western Sahara (no government form), Antarctica
CONTINENTS = {"AF": "Africa", "AS": "Asia", "EU": "Europe", "NA": "North America",
              "OC": "Oceania", "SA": "South America", "AN": "Antarctica"}

# Region: the first phrase of the Factbook's "Location" text, with its variants merged.
REGIONS = {
    "Southeastern Africa": "Southern Africa", "interior Western Africa": "Western Africa",
    "East-Central Africa": "Eastern Africa", "East-Central Africa; south of Sudan": "Eastern Africa",
    "north-eastern Africa": "Northern Africa", "Southwestern Europe": "Southern Europe",
    "south Central Europe": "Central Europe", "Southwestern Asia": "Caucasus",
    "Southeastern Asia": "Southeast Asia", "Northern Asia": "Eastern Asia",
    "Northern North America": "Northern America", "North America": "Northern America",
}
# Hand assignments by Factbook (GEC) code, where the Location text is not a region name.
REGION_BY_CODE = {
    "se": "Eastern Africa", "rs": "Eastern Europe", "fr": "Western Europe", "tu": "Middle East",
    "cy": "Southern Europe", "bf": "Caribbean", "mx": "Central America", "pp": "Melanesia",
    "as": "Australia and New Zealand", "nz": "Australia and New Zealand",
    "bp": "Melanesia", "fj": "Melanesia", "nh": "Melanesia",
    "fm": "Micronesia", "kr": "Micronesia", "nr": "Micronesia", "ps": "Micronesia", "rm": "Micronesia",
    "tn": "Polynesia", "tv": "Polynesia", "ws": "Polynesia",
}
# Government Form: the Factbook's government type, merged into a few forms. Hand calls by code.
FORM_BY_CODE = {
    "us": "Presidential republic", "cy": "Presidential republic",
    "is": "Parliamentary republic", "am": "Parliamentary republic",
    "cu": "One-party state", "ch": "One-party state", "kn": "One-party state",
    "la": "One-party state", "vm": "One-party state",
    "ir": "Theocracy", "af": "Theocracy", "vt": "Theocracy",
    "bm": "Military or transitional", "ly": "Military or transitional", "ym": "Military or transitional",
    "sy": "Military or transitional", "ng": "Military or transitional",
    "er": "Other", "an": "Other", "sz": "Other", "fm": "Other", "rm": "Other", "ae": "Other",
    "wz": "Absolute monarchy",
}


def government_form(code, text):
    if code in FORM_BY_CODE:
        return FORM_BY_CODE[code]
    t = html.unescape(text).lower().replace("\xa0", " ")
    if "absolute monarchy" in t:
        return "Absolute monarchy"
    if "constitutional monarchy" in t:
        return "Constitutional monarchy"
    if "semi-presidential" in t:
        return "Semi-presidential republic"
    if "presidential republic" in t:
        return "Presidential republic"
    if "parliamentary" in t and "republic" in t:
        return "Parliamentary republic"
    raise ValueError(f"no government form for {code}: {text}")


def clean(text):
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", text or "")).split())


def get(d, *keys):
    for k in keys:
        d = d.get(k, {}) if isinstance(d, dict) else {}
    return clean(d.get("text", "")) if isinstance(d, dict) else ""


def number(text):
    """The first number in a Factbook value, honouring million / billion / trillion."""
    m = re.search(r"(-?\d[\d,]*(?:\.\d+)?)\s*(million|billion|trillion)?", text)
    if not m:
        return None
    scale = {"million": 1e6, "billion": 1e9, "trillion": 1e12}.get(m.group(2), 1)
    return float(m.group(1).replace(",", "")) * scale


def whole(v):
    return "" if v is None else str(int(round(v)))


def latest(section, prefix):
    """The newest '<prefix> <year>' entry."""
    keys = sorted(k for k in section if re.fullmatch(re.escape(prefix) + r" \d{4}", k))
    return number(get(section, keys[-1])) if keys else None


geo = {}  # Factbook code -> countryInfo fields
for line in (SRC / "countryInfo.txt").read_text(encoding="utf-8").splitlines():
    if not line.startswith("#"):
        p = line.split("\t")
        geo[p[3].lower()] = p

countries, by_iso = [], {}
with tarfile.open(SRC / "factbook.tar.gz") as tar:
    for member in tar.getmembers():
        if not re.search(r"/[a-z-]+/[a-z]{2}\.json$", member.name):
            continue
        code = member.name[-7:-5]
        d = json.load(tar.extractfile(member))
        gov = d.get("Government", {})
        form_text = gov.get("Government type", {}).get("text", "")
        if not form_text or "Dependency status" in gov or code in NOT_COUNTRIES:
            continue
        info = geo[code]
        continent = "Asia" if code == "tt" else CONTINENTS[info[8]]
        location = get(d, "Geography", "Location").split(",")[0].strip()
        region = REGION_BY_CODE.get(code) or REGIONS.get(location, location)
        name = get(gov, "Country name", "conventional short form")
        if not name or name == "none":
            name = info[4]
        name = {"The Gambia": "Gambia", "The Netherlands": "Netherlands", "The Dominican": "Dominican Republic", "DRC": "DR Congo"}.get(name, name)
        capital = get(gov, "Capital", "name").split(";")[0].split(" (")[0].strip()
        if capital.startswith("no official capital"):
            capital = ""
        year = re.search(r"\b\d{3,4}\b", get(gov, "Independence"))
        area = next((v for k, v in d["Geography"].get("Area", {}).items() if k.strip() == "total"), {})
        econ = d.get("Economy", {})
        gdp = latest(econ.get("Real GDP (purchasing power parity)", {}), "Real GDP (purchasing power parity)")
        per_head = latest(econ.get("Real GDP per capita", {}), "Real GDP per capita")
        population = number(get(d, "People and Society", "Population", "total"))
        if population is None:
            population = number(get(d, "People and Society", "Population"))
        life = number(get(d, "People and Society", "Life expectancy at birth", "total population"))
        age = number(get(d, "People and Society", "Median age", "total"))
        countries.append([
            name, continent, region, government_form(code, form_text), capital,
            year.group(0) if year else "", whole(number(clean(area.get("text", "")))), whole(population),
            "" if life is None else life, "" if age is None else age,
            "" if gdp is None else round(gdp / 1e9, 2), whole(per_head),
        ])
        by_iso[info[0]] = (name, continent, region)
countries.sort(key=lambda r: r[0])
write("world-countries.csv",
      ["Country", "Continent", "Region", "Government Form", "Capital", "Independence Year",
       "Surface Area (sq km)", "Population", "Life Expectancy", "Median Age",
       "GDP (Billion USD)", "GDP Per Capita (USD)"], countries)

admin1 = {}
for line in (SRC / "admin1CodesASCII.txt").read_text(encoding="utf-8").splitlines():
    p = line.split("\t")
    admin1[p[0]] = p[1]
cities = []
with zipfile.ZipFile(SRC / "cities15000.zip") as z:
    for line in io.TextIOWrapper(z.open("cities15000.txt"), encoding="utf-8"):
        p = line.rstrip("\n").split("\t")
        name, feature, iso, a1, pop = p[1], p[7], p[8], p[10], int(p[14])
        # PPLX is a section of a city; PPLH, PPLQ and PPLW are historical or abandoned places.
        if iso not in by_iso or feature in ("PPLX", "PPLH", "PPLQ", "PPLW"):
            continue
        country, continent, region = by_iso[iso]
        district = admin1.get(f"{iso}.{a1}", "")
        cities.append([name, district, country, continent, region, pop, "Yes" if feature == "PPLC" else "No"])
cities.sort(key=lambda r: (-r[5], r[0], r[2]))
write("world-cities.csv",
      ["City", "District", "Country", "Continent", "Region", "City Population", "Is Capital"], cities[:1500])

# ---------- US leading causes of death (CDC NCHS) ----------

CENSUS = {
    "Northeast": "Connecticut Maine Massachusetts New_Hampshire Rhode_Island Vermont New_Jersey New_York Pennsylvania",
    "Midwest": "Illinois Indiana Michigan Ohio Wisconsin Iowa Kansas Minnesota Missouri Nebraska North_Dakota South_Dakota",
    "South": "Delaware Florida Georgia Maryland North_Carolina South_Carolina Virginia District_of_Columbia West_Virginia Alabama Kentucky Mississippi Tennessee Arkansas Louisiana Oklahoma Texas",
    "West": "Arizona Colorado Idaho Montana Nevada New_Mexico Utah Wyoming Alaska California Hawaii Oregon Washington",
}
census = {s.replace("_", " "): region for region, states in CENSUS.items() for s in states.split()}
deaths = [
    [int(r["year"]), r["state"], census[r["state"]], r["cause_name"], int(r["deaths"]), float(r["aadr"])]
    for r in read_csv("cdc.csv")
    if r["state"] != "United States" and r["cause_name"] != "All causes" and int(r["year"]) >= 2010
]
deaths.sort(key=lambda r: (r[0], r[1], r[3]))
write("us-causes-of-death.csv",
      ["Year", "State", "Census Region", "Cause of Death", "Deaths", "Death Rate (per 100k, age-adjusted)"], deaths)

# ---------- US occupations and wages (BLS OEWS, May 2024) ----------

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def xlsx_rows(data):
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        shared = ["".join(t.text or "" for t in si.iter(NS + "t"))
                  for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall(NS + "si")]
        for row in ET.fromstring(z.read("xl/worksheets/sheet1.xml")).iter(NS + "row"):
            cells = {}
            for c in row.findall(NS + "c"):
                col = re.match(r"[A-Z]+", c.get("r")).group(0)
                v = c.find(NS + "v")
                if c.get("t") == "s":
                    cells[col] = shared[int(v.text)]
                elif c.get("t") == "inlineStr":
                    cells[col] = "".join(t.text or "" for t in c.iter(NS + "t"))
                else:
                    cells[col] = v.text if v is not None else ""
            yield cells


with zipfile.ZipFile(SRC / "bls.zip") as z:
    table = xlsx_rows(z.read("oesm24nat/national_M2024_dl.xlsx"))
    head = next(table)
    records = [{head[k]: row.get(k, "") for k in head} for row in table]


def num(v):
    try:
        return int(round(float(v)))
    except ValueError:
        return ""  # BLS marks unavailable values with * and top-coded ones ($239,200 or more) with #


def pay_band(w):
    if w == "":
        return ""
    return "Under $40k" if w < 40000 else "$40k to $60k" if w < 60000 else "$60k to $90k" if w < 90000 else "$90k and over"


majors = {r["OCC_CODE"][:2]: re.sub(r" Occupations$", "", r["OCC_TITLE"]) for r in records if r["O_GROUP"] == "major"}
jobs = []
for r in records:
    if r["O_GROUP"] != "detailed":
        continue
    median = num(r["A_MEDIAN"])
    jobs.append([r["OCC_TITLE"], majors[r["OCC_CODE"][:2]], num(r["TOT_EMP"]), median,
                 num(r["A_MEAN"]), num(r["A_PCT10"]), num(r["A_PCT90"]), pay_band(1e9 if r["A_MEDIAN"] == "#" else median)])
write("us-occupations.csv",
      ["Occupation", "Major Group", "Employment", "Median Annual Wage", "Mean Annual Wage",
       "10th Percentile Wage", "90th Percentile Wage", "Pay Band"], jobs)

# ---------- US unemployment by industry (BLS CPS, via vega-datasets) ----------

unemp = json.loads((SRC / "unemp.json").read_text(encoding="utf-8"))
write("us-unemployment-by-industry.csv",
      ["Month", "Industry", "Unemployed (Thousands)", "Unemployment Rate (%)"],
      [[f"{r['year']}-{r['month']:02d}-01", r["series"], r["count"], r["rate"]] for r in unemp])

# ---------- Most-rated books (goodbooks-10k) ----------

books = sorted(read_csv("books.csv"), key=lambda r: -int(r["ratings_count"]))[:1000]


def language(code):
    if code.startswith("en"):
        return "English"
    names = {"ara": "Arabic", "fre": "French", "spa": "Spanish", "ger": "German", "nl": "Dutch",
             "ind": "Indonesian", "per": "Persian", "jpn": "Japanese", "por": "Portuguese",
             "mul": "Multiple", "dan": "Danish", "nor": "Norwegian", "swe": "Swedish", "ita": "Italian",
             "pol": "Polish", "tur": "Turkish", "vie": "Vietnamese", "rum": "Romanian", "fil": "Filipino"}
    return names[code] if code else "Unknown"


def period(y):
    if y == "":
        return "Unknown"
    if y < 1900:
        return "Before 1900"
    if y < 1950:
        return "1900 to 1949"
    return f"{y // 10 * 10}s"


rows = []
for r in books:
    year = int(float(r["original_publication_year"])) if r["original_publication_year"] else ""
    rows.append([r["title"], r["authors"].split(",")[0].strip(), year, period(year),
                 language(r["language_code"]), float(r["average_rating"]), int(r["ratings_count"]),
                 int(r["ratings_5"]), int(r["ratings_1"])])
write("popular-books.csv",
      ["Title", "Author", "Publication Year", "Publication Period", "Language", "Average Rating",
       "Ratings Count", "5-Star Ratings", "1-Star Ratings"], rows)

# ---------- Gapminder, Palmer penguins, Seattle weather ----------

write("gapminder.csv",
      ["Country", "Continent", "Year", "Life Expectancy", "Population", "GDP Per Capita"],
      [[r["country"], r["continent"], int(r["year"]), round(float(r["lifeExp"]), 2), int(float(r["pop"])),
        round(float(r["gdpPercap"]), 2)] for r in read_csv("gapminder.tsv", delimiter="\t")])


def blank(v):
    return "" if v == "NA" else v


write("penguins.csv",
      ["Species", "Island", "Bill Length (mm)", "Bill Depth (mm)", "Flipper Length (mm)", "Body Mass (g)", "Sex", "Year"],
      [[r["species"], r["island"], blank(r["bill_length_mm"]), blank(r["bill_depth_mm"]),
        blank(r["flipper_length_mm"]), blank(r["body_mass_g"]), blank(r["sex"]).title(), r["year"]]
       for r in read_csv("penguins.csv")])

MONTHS = "January February March April May June July August September October November December".split()
write("seattle-weather.csv",
      ["Date", "Year", "Month", "Weather", "Precipitation (mm)", "Max Temperature (C)", "Min Temperature (C)", "Wind (m/s)"],
      [[r["date"], int(r["date"][:4]), MONTHS[int(r["date"][5:7]) - 1], r["weather"].title(), r["precipitation"],
        r["temp_max"], r["temp_min"], r["wind"]] for r in read_csv("seattle.csv")])
