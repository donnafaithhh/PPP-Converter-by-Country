import os
import sys
import urllib.request
from pathlib import Path

URL = "https://api.worldbank.org/v2/en/indicator/PA.NUS.PPP?downloadformat=excel"
FILE_NAME = "PA.NUS.PPP.xls"  # fixed name, so each run replaces the last file


def main():
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / FILE_NAME
    temp = folder / (FILE_NAME + ".part")

    request = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(request, timeout=60) as response:
        data = response.read()

    # Make sure we got an Excel file, not an error page, before overwriting.
    if not data.startswith((b"\xd0\xcf\x11\xe0", b"PK\x03\x04")):
        raise ValueError("The server did not return an Excel file. Nothing was changed.")

    temp.write_bytes(data)
    os.replace(temp, target)  # overwrites an existing file
    print(f"Saved {len(data):,} bytes to {target}")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        sys.exit(f"Download failed: {error}")