# DWARF 3 Session Planner

Static 7-night astrophotography planner for a **DWARFLAB DWARF 3** smart telescope in **Brisbane, Australia** (`-27.4698°`, `153.0251°`, `25m`, `Australia/Brisbane` AEST). Zero backend, zero paid APIs, hosted on GitHub Pages. To keep exact home coordinates private, use **Away from Home** mode (GPS or pasted `lat, lon`) to store your exact observing spot locally in your browser's `localStorage`.

## Features
- **7-Night Forecast Cards** (tonight + next 6 nights) with side-by-side **Deep-Sky Score (0–100)** and **Lunar Score (0–100)**, hourly sky-obstruction strip, and rain-risk / model-disagreement alerts.
- **4-Model Weather Ensemble & Optical Cloud Scoring**: Queries Open-Meteo across **ECMWF (`ecmwf_ifs025`)**, **DWD ICON (`icon_seamless`)**, **NOAA GFS (`gfs_seamless`)**, and **JMA (`jma_seamless`)** in one keyless request, applies independent cloud-layer sky obstruction and sky/rain gating caps, and optimizes target best-shooting windows against hourly cloud cover.
- **Transparent Sub-Score Breakdowns**:
  - **Deep-Sky (100 pts)**: Sky Obstruction (40), Moon Interference & Target Separation (25), Astronomical Darkness -18° (15), Dew Spread (10), Wind (10), plus transparent Sky/Rain Cap deductions when cloud `>= 55%` or rain probability `>= 25%`.
  - **Lunar (100 pts)**: Phase Relief & Perigee Diameter Bonus (40), Evening Altitude & Duration above 30° before 01:00 AEST (30), Lunar Cloud Obstruction (20), Atmospheric Steadiness (10).
- **Automated Alerts**: `"Pivot to Moon"` badge when Deep-Sky < 60 and Lunar ≥ 70; `"Enable DWARF 3 Lens Defogger"` when dew-point spread < 3°C; `"Rain Risk"` when peak rain probability ≥ 25%; `"Model Disagreement"` when ensemble spread ≥ 40%.
- **Curated Southern-Sky Catalog**: 18 targets in [targets.json](targets.json) ranked nightly by peak altitude above `MIN_ALTITUDE = 30°`, dark-hour window, Moon separation, and window cloud cover, with **Duo-Band** vs **Astro (VIS)** filter recommendations, DWARF 3 starting points, and automatic mosaic flagging (`2.93° × 1.65°` / `175.8' × 99.0'` FOV, 85% threshold).
- **Away from Home Mode**: Header toggle supporting phone GPS (`navigator.geolocation`), keyless Open-Meteo town search or pasted `lat, lon` coordinates, 1-tap SEQ dark-sky presets (Lake Moogerah, Wivenhoe, Girraween, Bunya Mountains, North Stradbroke), and a field-adjustable `10°–30°` horizon floor powered in-browser by `astronomy.browser.min.js` + `away.js`.
- **Daily GitHub Actions Refresh**: `.github/workflows/update.yml` runs daily at `06:00 UTC` (16:00 AEST / 4:00 PM Brisbane time) + `workflow_dispatch`, refreshes `data.json`, and deploys to GitHub Pages.

## Customizing Minimum Horizon Floor
Edit `MIN_ALTITUDE` at the top of [generate.py](generate.py):
```python
MIN_ALTITUDE = 30  # Minimum target altitude in degrees
```

## Local Refresh
```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python generate.py
```
