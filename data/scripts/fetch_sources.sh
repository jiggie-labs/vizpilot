#!/bin/sh
# Download the raw sources into a NEW EMPTY folder, then run:
#   python3 -I build_datasets.py <that folder>
# Usage: sh fetch_sources.sh <empty folder>
set -eu
d="$1"
get() { curl -sSfL -o "$d/$1" "$2"; }
get factbook.tar.gz https://github.com/factbook/factbook.json/archive/144d6977b2b01ac1cbd220de754c0a005616760b.tar.gz
get countryInfo.txt https://download.geonames.org/export/dump/countryInfo.txt
get cities15000.zip https://download.geonames.org/export/dump/cities15000.zip
get admin1CodesASCII.txt https://download.geonames.org/export/dump/admin1CodesASCII.txt
get cdc.csv 'https://data.cdc.gov/resource/bi63-dtpu.csv?$limit=50000'
curl -sSfL -A data-fetch-script -o "$d/bls.zip" https://www.bls.gov/oes/special-requests/oesm24nat.zip
get books.csv https://raw.githubusercontent.com/zygmuntz/goodbooks-10k/master/books.csv
get gapminder.tsv https://raw.githubusercontent.com/jennybc/gapminder/main/inst/extdata/gapminder.tsv
get penguins.csv https://raw.githubusercontent.com/allisonhorst/palmerpenguins/main/inst/extdata/penguins.csv
get seattle.csv https://raw.githubusercontent.com/vega/vega-datasets/main/data/seattle-weather.csv
get unemp.json https://raw.githubusercontent.com/vega/vega-datasets/main/data/unemployment-across-industries.json
