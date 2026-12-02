"""Install the original OFL fonts and their notices at a known revision."""
import concurrent.futures
import json
import os
import sys
from pathlib import Path
from urllib.parse import quote
from urllib.request import urlopen

REVISION = "38f49ace70adb7c6cfa5953562eba3fd59a01cb7"
catalog = json.loads(Path(__file__).with_name("slide-fonts.json").read_text())
destination = Path(sys.argv[1])
destination.mkdir(parents=True, exist_ok=True)

def install(entry):
    directory, *files = entry
    for name in [*files, "OFL.txt"]:
        target = destination / (directory + "-OFL.txt" if name == "OFL.txt" else name)
        url = "https://raw.githubusercontent.com/google/fonts/" + REVISION + "/ofl/" + directory + "/" + quote(name)
        with urlopen(url, timeout=90) as source:
            data = source.read(32_000_001)
        if len(data) > 32_000_000 or (name.endswith(".ttf") and data[:4] != b"\x00\x01\x00\x00"):
            raise ValueError("Invalid font source for " + name)
        tmp = target.with_suffix(".part")
        tmp.write_bytes(data)
        os.replace(tmp, target)
    print(directory, flush=True)

with concurrent.futures.ThreadPoolExecutor(3) as pool:
    list(pool.map(install, catalog.values()))
