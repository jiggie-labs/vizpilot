# Sample data

`datasets/` holds the shared sample datasets (listed in `datasets/index.json`); `examples/` holds the example visualizations. Both are loaded at startup.

## Datasets

| File | Rows | Columns | Source | Licence | How it was derived |
|---|---|---|---|---|---|
| `world-countries.csv` | 196 | 12 | [factbook.json](https://github.com/factbook/factbook.json) (CIA World Factbook, commit `144d697`), [GeoNames](https://www.geonames.org) | Public domain (CC0); CC BY 4.0 | Sovereign states only (dependencies, the EU, Western Sahara and Antarctica left out). Continent from GeoNames (Timor-Leste set to Asia). Region is the first phrase of the Factbook's location text, with variants merged and some assigned by hand. Government Form merges the Factbook's government types into nine forms, with some hand calls. Independence Year is the first year in the Factbook's independence text, which for old states is a founding date. See `scripts/build_datasets.py`. |
| `world-cities.csv` | 1,500 | 7 | [GeoNames cities15000](https://download.geonames.org/export/dump/) | CC BY 4.0 | Cities in the countries above, without city sections and abandoned places, largest 1,500. Populations are GeoNames figures and mix city-proper and wider-area counts. |
| `us-causes-of-death.csv` | 4,080 | 6 | [CDC NCHS](https://data.cdc.gov/d/bi63-dtpu) | Public domain | 2010 to 2017, 50 states and DC, ten causes (no "All causes" or national rows). Census Region added. |
| `us-occupations.csv` | 831 | 8 | [BLS OEWS May 2024](https://www.bls.gov/oes/) | Public domain | Detailed occupations from the national file, with their major group. Pay Band is from the median annual wage. Blank wages are unavailable or top-coded ($239,200 or more). |
| `us-unemployment-by-industry.csv` | 1,708 | 4 | BLS CPS via [vega-datasets](https://github.com/vega/vega-datasets) | Public domain | Flattened from JSON. BLS.gov cannot vouch for the data or analyses derived from these data after they have been retrieved from BLS.gov. |
| `popular-books.csv` | 1,000 | 9 | [goodbooks-10k](https://github.com/zygmuntz/goodbooks-10k) | CC BY-SA 4.0 | 1,000 books with most ratings; first author only; language codes spelled out. This file is shared under CC BY-SA 4.0. |
| `gapminder.csv` | 1,704 | 6 | [Gapminder](https://www.gapminder.org) via [jennybc/gapminder](https://github.com/jennybc/gapminder) | CC BY 4.0 | Renamed columns, rounded numbers. |
| `penguins.csv` | 344 | 8 | [palmerpenguins](https://github.com/allisonhorst/palmerpenguins) | CC0 1.0 | Renamed columns; `NA` left blank. |
| `seattle-weather.csv` | 1,461 | 8 | NOAA via [vega-datasets](https://github.com/vega/vega-datasets) | Public domain | Added Year and Month. |
| `support-tickets.csv` | 3,025 | 5 | **Made up** by `scripts/make_support_tickets.py` | CC0 1.0 | Events of 600 invented help desk tickets, from a seeded script, for event sequences. No real people, companies or records. |

Not used: the MySQL `world` sample that the original TreeLike demo draws on (its page only says "Copyright Statistics Finland", with no licence grant we could confirm), and vega-datasets `movies` and `stocks` (no licence stated).

## Rebuild

```sh
d=$(mktemp -d)
sh data/scripts/fetch_sources.sh "$d"
python3 -I data/scripts/build_datasets.py "$d"
python3 -I data/scripts/make_support_tickets.py
python3 -I data/scripts/check_examples.py
```

GeoNames and CDC serve their latest files, so a rebuild can differ slightly. Run the check afterwards.
