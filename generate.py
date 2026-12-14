#!/usr/bin/env python3
"""Generate 7-night DWARF 3 astrophotography forecast JSON for Brisbane, Australia."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import ephem
import requests

MIN_ALTITUDE = 30  # Primary East-facing minimum altitude (clear North, obstructed South)
WEST_MIN_ALT = 45.0  # Secondary West-facing minimum altitude (overhead targets)
LATE_CUTOFF_HOUR = 22
LATE_CUTOFF_MINUTE = 30
BUCKET_QUOTAS: list[tuple[str, str, str, int]] = [
    ("east_prime", "east", "prime", 3),
    ("west_prime", "west", "prime", 2),
    ("east_late", "east", "late", 2),
    ("west_late", "west", "late", 1),
]
MPC_COMET_URL = "https://minorplanetcenter.net/iau/Ephemerides/Comets/Soft03Cmt.txt"

METEOR_SHOWERS: list[dict[str, Any]] = [
    {"name": "Quadrantids", "start": (12, 28), "end": (1, 12), "peak": (1, 4), "zhr": 110, "ra": "15:20:00", "dec": "+49:00:00", "note": "Low northern radiant from Brisbane; best pre-dawn."},
    {"name": "Eta Aquariids", "start": (4, 19), "end": (5, 28), "peak": (5, 6), "zhr": 50, "ra": "22:32:00", "dec": "-01:00:00", "note": "Prime Southern Hemisphere shower; fast meteors in East pre-dawn."},
    {"name": "Southern Delta Aquariids", "start": (7, 12), "end": (8, 23), "peak": (7, 30), "zhr": 25, "ra": "22:40:00", "dec": "-16:00:00", "note": "High overhead/East after midnight; faint steady stream."},
    {"name": "Perseids", "start": (7, 17), "end": (8, 24), "peak": (8, 13), "zhr": 100, "ra": "03:12:00", "dec": "+58:00:00", "note": "Very low on northern horizon from Brisbane; catch earthgrazers pre-dawn."},
    {"name": "Orionids", "start": (10, 2), "end": (11, 7), "peak": (10, 21), "zhr": 20, "ra": "06:20:00", "dec": "+16:00:00", "note": "Fast Halley debris; rises in East after 11 PM."},
    {"name": "Taurids", "start": (10, 10), "end": (11, 20), "peak": (11, 5), "zhr": 10, "ra": "03:40:00", "dec": "+15:00:00", "note": "Slow, bright fireballs; high in East/overhead."},
    {"name": "Leonids", "start": (11, 6), "end": (11, 30), "peak": (11, 18), "zhr": 15, "ra": "10:08:00", "dec": "+22:00:00", "note": "Very fast meteors; East pre-dawn."},
    {"name": "Puppid-Velids", "start": (12, 1), "end": (12, 15), "peak": (12, 7), "zhr": 10, "ra": "08:12:00", "dec": "-45:00:00", "note": "Southern sky shower; climbs high in East late night."},
    {"name": "Geminids", "start": (12, 4), "end": (12, 20), "peak": (12, 14), "zhr": 120, "ra": "07:28:00", "dec": "+32:00:00", "note": "Year's richest shower; rises NE late evening, peaks ~2 AM."},
]

LOCATION_NAME = "Brisbane, Australia"
LATITUDE = -27.4698
LONGITUDE = 153.0251
ELEVATION_M = 25
TIMEZONE = "Australia/Brisbane"  # Permanent AEST (UTC+10, no DST)
BRISBANE_TZ = ZoneInfo(TIMEZONE)

# DWARFLAB DWARF 3 Telephoto specs (35mm aperture, 150mm f/4.3, Sony IMX678)
DWARF3_FOV_MAJOR_ARCMIN = 175.8  # 2.93°
DWARF3_FOV_MINOR_ARCMIN = 99.0   # 1.65°
MOSAIC_FILL_THRESHOLD = 0.85     # Flag mosaic if major > 149.43' or minor > 84.15'

OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast"
ENSEMBLE_MODELS: list[tuple[str, str]] = [
    ("ecmwf_ifs025", "ECMWF"),
    ("icon_seamless", "ICON"),
    ("gfs_seamless", "GFS"),
    ("jma_seamless", "JMA"),
]
BASE_DIR = Path(__file__).resolve().parent
TARGETS_PATH = BASE_DIR / "targets.json"
OUTPUT_PATH = BASE_DIR / "data.json"


def load_targets() -> list[dict[str, Any]]:
    raw = json.loads(TARGETS_PATH.read_text(encoding="utf-8"))
    return [
        {**entry, "size_arcmin": (int(entry["size_arcmin"][0]), int(entry["size_arcmin"][1]))}
        for entry in raw
    ]


TARGETS: list[dict[str, Any]] = load_targets()

LUNAR_TERMINATOR_GUIDE: list[tuple[float, float, list[str]]] = [
    (0.0, 1.5, ["Thin crescent limb only — wait 24–48h for Mare Crisium relief"]),
    (1.5, 4.0, ["Mare Crisium", "Langrenus & Petavius"]),
    (4.0, 6.5, ["Theophilus, Cyrillus & Catharina", "Posidonius & Atlas"]),
    (6.5, 8.5, ["Montes Apenninus & Rima Hadley", "Ptolemaeus, Alphonsus & Arzachel"]),
    (8.5, 11.5, ["Copernicus & Montes Carpatus", "Clavius & Plato"]),
    (11.5, 13.8, ["Sinus Iridum (Bay of Rainbows)", "Schickard & Aristarchus Plateau"]),
    (13.8, 16.0, ["Tycho & Copernicus ray systems", "Aristarchus & Mare Imbrium albedo contrasts"]),
    (16.0, 19.5, ["Mare Crisium (sunset shadows)", "Langrenus & Cleomedes"]),
    (19.5, 23.0, ["Montes Apenninus & Archimedes", "Rupes Recta (Straight Wall) & Walther"]),
    (23.0, 26.5, ["Copernicus (sunset lighting)", "Kepler, Aristarchus & Oceanus Procellarum"]),
    (26.5, 30.0, ["Grimaldi & Montes Cordillera rim", "Schröter's Valley (waning crescent)"]),
]


@dataclass(frozen=True)
class WeatherSummary:
    effective_cloud: float
    lunar_effective_cloud: float
    total_cloud: float
    cloud_low: float
    cloud_mid: float
    cloud_high: float
    temp_c: float
    dew_point_c: float
    dew_spread_c: float
    humidity_pct: float
    wind_kmh: float
    peak_rain_prob: float
    mean_rain_prob: float
    per_model_cloud: dict[str, int]
    model_spread_pct: int


def clamp(val: float, low: float, high: float) -> float:
    return max(low, min(high, val))


def to_ephem_date(dt: datetime) -> ephem.Date:
    utc_naive = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return ephem.Date(utc_naive)


def from_ephem_date(ed: ephem.Date) -> datetime:
    return ephem.Date(ed).datetime().replace(tzinfo=timezone.utc).astimezone(BRISBANE_TZ)


def make_observer(horizon_deg: str = "0", pressure: float = 1010.0) -> ephem.Observer:
    obs = ephem.Observer()
    # PyEphem treats floats as radians; strings are parsed as decimal degrees.
    obs.lat = str(LATITUDE)
    obs.lon = str(LONGITUDE)
    obs.elevation = ELEVATION_M
    obs.horizon = horizon_deg
    obs.pressure = pressure
    return obs


def format_hm(dt: datetime | None, base_date: date | None = None) -> str | None:
    if dt is None:
        return None
    local_dt = dt.astimezone(BRISBANE_TZ)
    hm = local_dt.strftime("%H:%M")
    if base_date is not None and local_dt.date() > base_date:
        return f"{hm} (+1d)"
    return hm


def evaluate_mosaic(size_arcmin: tuple[int, int]) -> tuple[bool, str | None]:
    w, h = size_arcmin
    major = max(w, h)
    minor = min(w, h)
    limit_major = MOSAIC_FILL_THRESHOLD * DWARF3_FOV_MAJOR_ARCMIN
    limit_minor = MOSAIC_FILL_THRESHOLD * DWARF3_FOV_MINOR_ARCMIN
    if major <= limit_major and minor <= limit_minor:
        return False, None
    cols = max(2, math.ceil(major / limit_major))
    rows = max(2, math.ceil(minor / limit_minor))
    return True, f"Mosaic recommended ({cols}x{rows})"


def recommended_filter(category: str) -> str:
    return "Duo-Band" if category.startswith("Emission") else "Astro (VIS)"


def east_floor_deg(az_deg: float, base_floor: float = MIN_ALTITUDE) -> float:
    """East horizon floor: 30° clear North-to-SE, ramping to 45° at due South (180°) for southern obstruction."""
    if az_deg <= 135.0:
        return float(base_floor)
    return float(base_floor) + (45.0 - float(base_floor)) * ((az_deg - 135.0) / 45.0)


def is_aspect_visible(alt_deg: float, az_deg: float, aspect: str) -> bool:
    if aspect == "east":
        return 0.0 <= az_deg < 180.0 and alt_deg >= east_floor_deg(az_deg)
    return 180.0 <= az_deg < 360.0 and alt_deg >= WEST_MIN_ALT


def compass_dir(az_deg: float) -> str:
    dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
    return dirs[int((az_deg + 11.25) // 22.5) % 16]


def dwarf3_framing_bonus(size_arcmin: tuple[int, int]) -> float:
    major = max(size_arcmin)
    if 20 <= major <= 150:
        return 8.0
    if 10 <= major < 20 or 150 < major <= 300:
        return 4.0
    return 0.0


def fetch_bright_comets() -> list[ephem.EllipticalBody]:
    """Fetch active comet orbital elements from MPC (fail-safe; returns [] on error)."""
    try:
        resp = requests.get(MPC_COMET_URL, timeout=5)
        resp.raise_for_status()
    except Exception:
        return []
    comets: list[ephem.EllipticalBody] = []
    for line in resp.text.splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        try:
            comets.append(ephem.readdb(s))
        except Exception:
            continue
    return comets


def _in_mmdd_window(d: date, start_mmdd: tuple[int, int], end_mmdd: tuple[int, int]) -> bool:
    cur = (d.month, d.day)
    if start_mmdd <= end_mmdd:
        return start_mmdd <= cur <= end_mmdd
    return cur >= start_mmdd or cur <= end_mmdd


def _days_from_peak(d: date, peak_mmdd: tuple[int, int]) -> int:
    best = 999
    for yr in (d.year - 1, d.year, d.year + 1):
        try:
            pk = date(yr, peak_mmdd[0], peak_mmdd[1])
            diff = abs((d - pk).days)
            if diff < best:
                best = diff
        except ValueError:
            continue
    return best


def evaluate_transients(
    evening_date: date,
    astro_start: datetime,
    astro_end: datetime,
    moon_illum_pct: float,
    comets: list[ephem.EllipticalBody],
) -> list[dict[str, Any]]:
    transients: list[dict[str, Any]] = []
    if astro_end <= astro_start:
        return transients

    obs = make_observer(horizon_deg="0", pressure=1010.0)
    dark_times = sample_times(astro_start, astro_end, step_minutes=20)

    # 1. Active Meteor Showers
    for sh in METEOR_SHOWERS:
        if not _in_mmdd_window(evening_date, sh["start"], sh["end"]):
            continue
        peak_dist = _days_from_peak(evening_date, sh["peak"])
        radiant = ephem.FixedBody()
        radiant._ra = sh["ra"]
        radiant._dec = sh["dec"]
        radiant._epoch = ephem.J2000
        alts: list[float] = []
        for dt in dark_times:
            obs.date = to_ephem_date(dt)
            radiant.compute(obs)
            alts.append(math.degrees(float(radiant.alt)))
        max_rad_alt = max(alts) if alts else -90.0
        status = "Peak Night" if peak_dist <= 1 else ("Near Peak" if peak_dist <= 3 else "Active")
        moon_note = "Dark moonless sky" if moon_illum_pct < 25 else ("Moderate moon" if moon_illum_pct < 60 else "Bright moon washes faint meteors")
        transients.append({
            "kind": "Meteor Shower",
            "title": f"{sh['name']} ({status})",
            "detail": f"ZHR ~{sh['zhr']} · Radiant max {round(max_rad_alt)}° · {moon_note}. {sh['note']}",
            "priority": 1 if peak_dist <= 1 else (2 if peak_dist <= 3 else 4),
        })

    # 2. Bright Comets (mag <= 10.5 and clearing 25° during darkness)
    best_comets: list[tuple[float, dict[str, Any]]] = []
    for c_body in comets:
        c_alts: list[tuple[float, float, datetime]] = []
        c_mag = 99.0
        for dt in dark_times:
            obs.date = to_ephem_date(dt)
            c_body.compute(obs)
            alt = math.degrees(float(c_body.alt))
            az = math.degrees(float(c_body.az))
            c_mag = float(c_body.mag)
            if c_mag > 10.5:
                break
            if alt >= 25.0:
                c_alts.append((alt, az, dt))
        if c_alts and c_mag <= 10.5:
            pk_alt, pk_az, pk_dt = max(c_alts, key=lambda x: x[0])
            aspect = "East" if pk_az < 180.0 else "West"
            best_comets.append((
                c_mag,
                {
                    "kind": "Comet",
                    "title": f"Comet {c_body.name} (mag {c_mag:.1f})",
                    "detail": f"Peaks {round(pk_alt)}° {compass_dir(pk_az)} ({aspect}) at {format_hm(pk_dt, evening_date)}.",
                    "priority": 1,
                },
            ))
    best_comets.sort(key=lambda x: x[0])
    for _, item in best_comets[:2]:
        transients.append(item)

    # 3. Bright Planets well-placed in East (>=30°) or West (>=45°) during darkness
    for p_name, p_body in [("Jupiter", ephem.Jupiter()), ("Saturn", ephem.Saturn()), ("Mars", ephem.Mars())]:
        p_alts: list[tuple[float, float, datetime]] = []
        p_mag = 99.0
        for dt in dark_times:
            obs.date = to_ephem_date(dt)
            p_body.compute(obs)
            alt = math.degrees(float(p_body.alt))
            az = math.degrees(float(p_body.az))
            p_mag = float(p_body.mag)
            if is_aspect_visible(alt, az, "east") or is_aspect_visible(alt, az, "west"):
                p_alts.append((alt, az, dt))
        if len(p_alts) >= 2 and p_mag <= 1.2:
            pk_alt, pk_az, pk_dt = max(p_alts, key=lambda x: x[0])
            aspect = "East" if pk_az < 180.0 else "West"
            transients.append({
                "kind": "Planet",
                "title": f"{p_name} (mag {p_mag:+.1f})",
                "detail": f"Peaks {round(pk_alt)}° {compass_dir(pk_az)} ({aspect}) at {format_hm(pk_dt, evening_date)} — optional lunar/planetary video mode.",
                "priority": 3,
            })

    transients.sort(key=lambda x: x["priority"])
    return transients[:4]


def compute_dso_obstruction(low: float, mid: float, high: float, total: float = 0.0) -> float:
    trans = (
        (1.0 - 1.00 * (low / 100.0))
        * (1.0 - 0.95 * (mid / 100.0))
        * (1.0 - 0.85 * (high / 100.0))
    )
    return min(100.0, max(100.0 * (1.0 - trans), 0.85 * total))


def compute_lunar_obstruction(low: float, mid: float, high: float, total: float = 0.0) -> float:
    trans = (
        (1.0 - 1.00 * (low / 100.0))
        * (1.0 - 0.85 * (mid / 100.0))
        * (1.0 - 0.45 * (high / 100.0))
    )
    return min(100.0, max(100.0 * (1.0 - trans), 0.50 * total))


def blend_sorted_models(vals: list[float]) -> float:
    if not vals:
        return 0.0
    s = sorted(vals)
    if len(s) == 4:
        return 0.10 * s[0] + 0.25 * s[1] + 0.30 * s[2] + 0.35 * s[3]
    if len(s) == 3:
        return 0.20 * s[0] + 0.35 * s[1] + 0.45 * s[2]
    return sum(s) / len(s)


def fetch_open_meteo() -> list[dict[str, Any]]:
    params = {
        "latitude": LATITUDE,
        "longitude": LONGITUDE,
        "hourly": ",".join(
            [
                "cloud_cover",
                "cloud_cover_low",
                "cloud_cover_mid",
                "cloud_cover_high",
                "temperature_2m",
                "dew_point_2m",
                "relative_humidity_2m",
                "wind_speed_10m",
                "precipitation_probability",
            ]
        ),
        "models": ",".join(model_key for model_key, _ in ENSEMBLE_MODELS),
        "timezone": TIMEZONE,
        "forecast_days": 8,
        "wind_speed_unit": "kmh",
    }
    resp = requests.get(OPEN_METEO_URL, params=params, timeout=20)
    resp.raise_for_status()
    payload = resp.json()
    hourly = payload["hourly"]
    times = hourly["time"]
    records: list[dict[str, Any]] = []

    def non_null(var_name: str, idx: int) -> list[float]:
        out: list[float] = []
        for model_key, _ in ENSEMBLE_MODELS:
            arr = hourly.get(f"{var_name}_{model_key}")
            if arr is not None and arr[idx] is not None:
                out.append(float(arr[idx]))
        if not out:
            fallback = hourly.get(var_name)
            if fallback is not None and fallback[idx] is not None:
                out.append(float(fallback[idx]))
        return out

    for idx, t_str in enumerate(times):
        dt = datetime.fromisoformat(t_str).replace(tzinfo=BRISBANE_TZ)
        dso_list: list[float] = []
        lun_list: list[float] = []
        low_list: list[float] = []
        mid_list: list[float] = []
        high_list: list[float] = []
        total_list: list[float] = []
        per_model_dso: dict[str, float] = {}

        for model_key, label in ENSEMBLE_MODELS:
            lo_arr = hourly.get(f"cloud_cover_low_{model_key}")
            mi_arr = hourly.get(f"cloud_cover_mid_{model_key}")
            hi_arr = hourly.get(f"cloud_cover_high_{model_key}")
            to_arr = hourly.get(f"cloud_cover_{model_key}")
            if lo_arr is None or mi_arr is None or hi_arr is None:
                continue
            lo = lo_arr[idx]
            mi = mi_arr[idx]
            hi = hi_arr[idx]
            to = to_arr[idx] if to_arr is not None else None
            if lo is None or mi is None or hi is None:
                continue
            lo_f = float(lo)
            mi_f = float(mi)
            hi_f = float(hi)
            to_f = float(to) if to is not None else 0.0
            dso_val = compute_dso_obstruction(lo_f, mi_f, hi_f, to_f)
            lun_val = compute_lunar_obstruction(lo_f, mi_f, hi_f, to_f)
            dso_list.append(dso_val)
            lun_list.append(lun_val)
            low_list.append(lo_f)
            mid_list.append(mi_f)
            high_list.append(hi_f)
            total_list.append(to_f)
            per_model_dso[label] = dso_val

        eff_cloud = blend_sorted_models(dso_list)
        lunar_eff_cloud = blend_sorted_models(lun_list)
        low = blend_sorted_models(low_list)
        mid = blend_sorted_models(mid_list)
        high = blend_sorted_models(high_list)
        total_cloud = blend_sorted_models(total_list)

        temps = non_null("temperature_2m", idx)
        dews = non_null("dew_point_2m", idx)
        rhs = non_null("relative_humidity_2m", idx)
        winds = non_null("wind_speed_10m", idx)
        rains = non_null("precipitation_probability", idx)

        temp = sum(temps) / len(temps)
        dew = sum(dews) / len(dews)
        rh = sum(rhs) / len(rhs) if rhs else 0.0
        wind = sum(winds) / len(winds) if winds else 0.0
        rain_prob = sum(rains) / len(rains) if rains else 0.0

        records.append(
            {
                "dt": dt,
                "eff_cloud": eff_cloud,
                "lunar_eff_cloud": lunar_eff_cloud,
                "total_cloud": total_cloud,
                "low": low,
                "mid": mid,
                "high": high,
                "temp": temp,
                "dew": dew,
                "spread": temp - dew,
                "rh": rh,
                "wind": wind,
                "rain_prob": rain_prob,
                "per_model_dso": per_model_dso,
            }
        )
    return records


def summarize_weather(
    records: list[dict[str, Any]], start_dt: datetime, end_dt: datetime
) -> WeatherSummary:
    weighted: list[tuple[float, dict[str, Any]]] = []
    for rec in records:
        win_start = rec["dt"] - timedelta(minutes=30)
        win_end = rec["dt"] + timedelta(minutes=30)
        overlap_start = max(start_dt, win_start)
        overlap_end = min(end_dt, win_end)
        overlap_sec = (overlap_end - overlap_start).total_seconds()
        if overlap_sec > 0:
            weighted.append((overlap_sec, rec))

    if not weighted:
        mid = start_dt + (end_dt - start_dt) / 2
        nearest = min(records, key=lambda r: abs((r["dt"] - mid).total_seconds()))
        weighted = [(1.0, nearest)]

    total_w = sum(w for w, _ in weighted)

    def avg(key: str) -> float:
        return sum(w * rec[key] for w, rec in weighted) / total_w

    per_model_cloud: dict[str, int] = {}
    for _, label in ENSEMBLE_MODELS:
        m_items = [(w, rec["per_model_dso"][label]) for w, rec in weighted if label in rec["per_model_dso"]]
        if m_items:
            m_w = sum(w for w, _ in m_items)
            per_model_cloud[label] = int(round(sum(w * v for w, v in m_items) / m_w))

    model_spread_pct = (
        max(per_model_cloud.values()) - min(per_model_cloud.values())
        if len(per_model_cloud) >= 2
        else 0
    )
    peak_rain_prob = max(rec["rain_prob"] for _, rec in weighted)

    temp_c = avg("temp")
    dew_c = avg("dew")
    return WeatherSummary(
        effective_cloud=avg("eff_cloud"),
        lunar_effective_cloud=avg("lunar_eff_cloud"),
        total_cloud=avg("total_cloud"),
        cloud_low=avg("low"),
        cloud_mid=avg("mid"),
        cloud_high=avg("high"),
        temp_c=temp_c,
        dew_point_c=dew_c,
        dew_spread_c=temp_c - dew_c,
        humidity_pct=avg("rh"),
        wind_kmh=avg("wind"),
        peak_rain_prob=peak_rain_prob,
        mean_rain_prob=avg("rain_prob"),
        per_model_cloud=per_model_cloud,
        model_spread_pct=model_spread_pct,
    )


def compute_sun_windows(evening_date: date) -> dict[str, Any]:
    noon = datetime.combine(evening_date, time(12, 0), tzinfo=BRISBANE_TZ)
    sun = ephem.Sun()

    obs_horizon = make_observer(horizon_deg="0", pressure=1010.0)
    obs_horizon.date = to_ephem_date(noon)
    sunset = from_ephem_date(obs_horizon.next_setting(sun))
    sunrise = from_ephem_date(obs_horizon.next_rising(sun, start=to_ephem_date(sunset)))

    obs_naut = make_observer(horizon_deg="-12", pressure=0.0)
    obs_naut.date = to_ephem_date(noon)
    try:
        naut_start = from_ephem_date(obs_naut.next_setting(sun, use_center=True))
        naut_end = from_ephem_date(obs_naut.next_rising(sun, start=to_ephem_date(naut_start), use_center=True))
    except (ephem.AlwaysUpError, ephem.NeverUpError):
        naut_start, naut_end = sunset, sunrise

    obs_astro = make_observer(horizon_deg="-18", pressure=0.0)
    obs_astro.date = to_ephem_date(noon)
    try:
        astro_start = from_ephem_date(obs_astro.next_setting(sun, use_center=True))
        astro_end = from_ephem_date(obs_astro.next_rising(sun, start=to_ephem_date(astro_start), use_center=True))
        dark_hours = max(0.0, (astro_end - astro_start).total_seconds() / 3600.0)
    except ephem.AlwaysUpError:
        astro_start = sunset + (sunrise - sunset) / 2
        astro_end = astro_start
        dark_hours = 0.0
    except ephem.NeverUpError:
        astro_start, astro_end = sunset, sunrise
        dark_hours = (astro_end - astro_start).total_seconds() / 3600.0

    return {
        "sunset": sunset,
        "sunrise": sunrise,
        "naut_start": naut_start,
        "naut_end": naut_end,
        "astro_start": astro_start,
        "astro_end": astro_end,
        "dark_hours": dark_hours,
    }


def classify_moon_phase(mid_ed: ephem.Date, illum_pct: float) -> str:
    prev_new = ephem.previous_new_moon(mid_ed)
    next_new = ephem.next_new_moon(mid_ed)
    prev_fq = ephem.previous_first_quarter_moon(mid_ed)
    next_fq = ephem.next_first_quarter_moon(mid_ed)
    prev_full = ephem.previous_full_moon(mid_ed)
    next_full = ephem.next_full_moon(mid_ed)
    prev_lq = ephem.previous_last_quarter_moon(mid_ed)
    next_lq = ephem.next_last_quarter_moon(mid_ed)

    near_tol_days = 0.9
    if min(abs(mid_ed - prev_new), abs(next_new - mid_ed)) <= near_tol_days or illum_pct < 3.0:
        return "New Moon"
    if min(abs(mid_ed - prev_full), abs(next_full - mid_ed)) <= near_tol_days or illum_pct > 97.5:
        return "Full Moon"
    if min(abs(mid_ed - prev_fq), abs(next_fq - mid_ed)) <= near_tol_days:
        return "First Quarter"
    if min(abs(mid_ed - prev_lq), abs(next_lq - mid_ed)) <= near_tol_days:
        return "Last Quarter"

    waxing = next_full < next_new
    if waxing:
        return "Waxing Crescent" if illum_pct < 50.0 else "Waxing Gibbous"
    return "Waning Gibbous" if illum_pct >= 50.0 else "Waning Crescent"


def get_terminator_features(age_days: float) -> list[str]:
    for low_age, high_age, features in LUNAR_TERMINATOR_GUIDE:
        if low_age <= age_days < high_age:
            return features
    return LUNAR_TERMINATOR_GUIDE[-1][2]


def compute_moon_details(
    evening_date: date, sunset: datetime, sunrise: datetime, astro_start: datetime, astro_end: datetime
) -> dict[str, Any]:
    moon = ephem.Moon()
    obs_hor = make_observer(horizon_deg="0", pressure=1010.0)
    obs_hor.date = to_ephem_date(sunset)
    moon.compute(obs_hor)

    if math.degrees(float(moon.alt)) > 0.0:
        moonrise = from_ephem_date(obs_hor.previous_rising(moon, start=to_ephem_date(sunset)))
        moonset = from_ephem_date(obs_hor.next_setting(moon, start=to_ephem_date(sunset)))
    else:
        next_rise = from_ephem_date(obs_hor.next_rising(moon, start=to_ephem_date(sunset)))
        if next_rise < sunrise:
            moonrise = next_rise
            moonset = from_ephem_date(obs_hor.next_setting(moon, start=to_ephem_date(next_rise)))
        else:
            moonrise = from_ephem_date(obs_hor.previous_rising(moon, start=to_ephem_date(sunset)))
            moonset = from_ephem_date(obs_hor.next_setting(moon, start=to_ephem_date(moonrise)))

    astro_mid = astro_start + (astro_end - astro_start) / 2
    obs_mid = make_observer(horizon_deg="0", pressure=1010.0)
    mid_ed = to_ephem_date(astro_mid)
    obs_mid.date = mid_ed
    moon.compute(obs_mid)

    illum_pct = round(float(moon.phase), 1)
    diam_arcmin = round(float(moon.size) / 60.0, 1)
    age_days = round(float(mid_ed - ephem.previous_new_moon(mid_ed)), 1)
    phase_name = classify_moon_phase(mid_ed, illum_pct)

    # Sample Moon over dark window
    obs_sample = make_observer(horizon_deg="0", pressure=1010.0)
    dark_samples = sample_times(astro_start, astro_end, step_minutes=5)
    dark_up_count = 0
    for dt in dark_samples:
        obs_sample.date = to_ephem_date(dt)
        moon.compute(obs_sample)
        if math.degrees(float(moon.alt)) > 0.0:
            dark_up_count += 1
    moon_dark_up_hours = dark_up_count * (5.0 / 60.0)

    # Sample Moon over evening lunar window [sunset, 01:00 AEST]
    cutoff_1am = datetime.combine(evening_date + timedelta(days=1), time(1, 0), tzinfo=BRISBANE_TZ)
    eve_samples = sample_times(sunset, cutoff_1am, step_minutes=5)
    eve_alts: list[tuple[datetime, float]] = []
    for dt in eve_samples:
        obs_sample.date = to_ephem_date(dt)
        moon.compute(obs_sample)
        eve_alts.append((dt, math.degrees(float(moon.alt))))

    eve_peak_dt, eve_peak_alt = max(eve_alts, key=lambda x: x[1])
    eve_above = [dt for dt, alt in eve_alts if alt >= MIN_ALTITUDE]
    eve_hours_above = len(eve_above) * (5.0 / 60.0)

    # Active lunar window for weather evaluation & target block display
    if eve_above:
        lunar_win_start, lunar_win_end = eve_above[0], eve_above[-1] + timedelta(minutes=5)
        win_peak_dt, win_peak_alt = eve_peak_dt, eve_peak_alt
    else:
        full_samples = sample_times(sunset, sunrise, step_minutes=5)
        full_alts: list[tuple[datetime, float]] = []
        for dt in full_samples:
            obs_sample.date = to_ephem_date(dt)
            moon.compute(obs_sample)
            full_alts.append((dt, math.degrees(float(moon.alt))))
        full_above = [dt for dt, alt in full_alts if alt >= MIN_ALTITUDE]
        if full_above:
            lunar_win_start, lunar_win_end = full_above[0], full_above[-1] + timedelta(minutes=5)
            win_peak_dt, win_peak_alt = max(
                ((dt, alt) for dt, alt in full_alts if alt >= MIN_ALTITUDE), key=lambda x: x[1]
            )
        else:
            lunar_win_start, lunar_win_end = sunset, cutoff_1am
            win_peak_dt, win_peak_alt = max(full_alts, key=lambda x: x[1])

    return {
        "moonrise": moonrise,
        "moonset": moonset,
        "illum_pct": illum_pct,
        "diam_arcmin": diam_arcmin,
        "age_days": age_days,
        "phase_name": phase_name,
        "terminator_features": get_terminator_features(age_days),
        "dark_up_hours": moon_dark_up_hours,
        "evening_peak_alt": eve_peak_alt,
        "evening_hours_above": eve_hours_above,
        "lunar_win_start": lunar_win_start,
        "lunar_win_end": lunar_win_end,
        "lunar_peak_alt": round(win_peak_alt, 1),
        "lunar_peak_time": win_peak_dt,
    }


def sample_times(start_dt: datetime, end_dt: datetime, step_minutes: int = 5) -> list[datetime]:
    if end_dt <= start_dt:
        return [start_dt]
    out: list[datetime] = []
    cur = start_dt
    step = timedelta(minutes=step_minutes)
    while cur < end_dt:
        out.append(cur)
        cur += step
    if not out:
        out.append(start_dt)
    return out


def refine_crossing(
    body: ephem.FixedBody, obs: ephem.Observer, dt_a: datetime, dt_b: datetime, rising: bool
) -> datetime:
    cur = dt_a
    best = dt_b if rising else dt_a
    while cur <= dt_b:
        obs.date = to_ephem_date(cur)
        body.compute(obs)
        alt = math.degrees(float(body.alt))
        if rising and alt >= MIN_ALTITUDE:
            return cur
        if not rising and alt < MIN_ALTITUDE:
            return cur
        best = cur
        cur += timedelta(minutes=1)
    return best


def evaluate_targets(
    evening_date: date,
    astro_start: datetime,
    astro_end: datetime,
    moon_illum_pct: float,
    weather_records: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, list[dict[str, Any]]], float | None]:
    empty_groups = {key: [] for key, _, _, _ in BUCKET_QUOTAS}
    if astro_end <= astro_start:
        return [], empty_groups, None

    obs = make_observer(horizon_deg="0", pressure=1010.0)
    moon = ephem.Moon()
    dark_times = sample_times(astro_start, astro_end, step_minutes=5)
    late_cutoff = datetime.combine(evening_date, time(LATE_CUTOFF_HOUR, LATE_CUTOFF_MINUTE), tzinfo=BRISBANE_TZ)

    # Precompute Moon altitudes and nearest hourly cloud obstruction at each dark sample
    dark_moon_alt: list[float] = []
    dark_cloud: list[float] = []
    for dt in dark_times:
        obs.date = to_ephem_date(dt)
        moon.compute(obs)
        dark_moon_alt.append(math.degrees(float(moon.alt)))
        nearest_rec = min(weather_records, key=lambda r: abs((r["dt"] - dt).total_seconds()))
        dark_cloud.append(nearest_rec["eff_cloud"])

    bucket_candidates: dict[str, list[dict[str, Any]]] = {key: [] for key, _, _, _ in BUCKET_QUOTAS}

    for spec in TARGETS:
        body = ephem.FixedBody()
        body._ra = spec["ra"]
        body._dec = spec["dec"]
        body._epoch = ephem.J2000

        dark_alts: list[float] = []
        dark_azs: list[float] = []
        dark_seps: list[float] = []
        for dt in dark_times:
            obs.date = to_ephem_date(dt)
            body.compute(obs)
            moon.compute(obs)
            dark_alts.append(math.degrees(float(body.alt)))
            dark_azs.append(math.degrees(float(body.az)))
            dark_seps.append(math.degrees(float(ephem.separation(moon, body))))

        beauty = float(spec.get("beauty_score", 7))
        framing_pts = dwarf3_framing_bonus(spec["size_arcmin"])
        mosaic_rec, mosaic_label = evaluate_mosaic(spec["size_arcmin"])
        is_emission = spec["category"].startswith("Emission")

        for bucket_key, aspect, session_kind, _ in BUCKET_QUOTAS:
            slot_idx = [
                i
                for i, dt in enumerate(dark_times)
                if (
                    (session_kind == "prime" and dt < late_cutoff)
                    or (session_kind == "late" and dt >= late_cutoff)
                )
                and is_aspect_visible(dark_alts[i], dark_azs[i], aspect)
            ]
            slot_hours = len(slot_idx) * (5.0 / 60.0)
            if slot_hours < 0.5:
                continue

            # Contiguous runs within this (aspect, session) slot
            runs: list[list[int]] = []
            for idx in slot_idx:
                if not runs or idx != runs[-1][-1] + 1:
                    runs.append([idx])
                else:
                    runs[-1].append(idx)
            longest_run = max(runs, key=len)
            if len(longest_run) < 6:
                continue

            win_len = min(len(longest_run), 36)
            best_slice = longest_run[:win_len]
            best_win_val = -1e9
            for start_pos in range(len(longest_run) - win_len + 1):
                sl = longest_run[start_pos : start_pos + win_len]
                val = sum(
                    dark_alts[i]
                    - (12.0 * (moon_illum_pct / 100.0) if dark_moon_alt[i] > 0.0 else 0.0)
                    - 0.45 * dark_cloud[i]
                    for i in sl
                )
                if val > best_win_val:
                    best_win_val = val
                    best_slice = sl

            win_start_dt = dark_times[best_slice[0]]
            win_end_dt = dark_times[best_slice[-1]] + timedelta(minutes=5)
            win_mid_idx = best_slice[len(best_slice) // 2]
            win_moon_sep = round(dark_seps[win_mid_idx])
            win_cloud_pct = round(sum(dark_cloud[i] for i in best_slice) / len(best_slice))
            moon_up_in_win = any(dark_moon_alt[i] > 0.0 for i in best_slice)

            peak_idx = max(slot_idx, key=lambda i: dark_alts[i])
            peak_alt = dark_alts[peak_idx]
            peak_dt = dark_times[peak_idx]
            mid_az = dark_azs[win_mid_idx]

            sim_seps = [dark_seps[i] for i in slot_idx if dark_moon_alt[i] > 0.0]
            min_sim_sep = min(sim_seps) if sim_seps else None

            if not moon_up_in_win:
                moon_factor = 25.0
            else:
                moon_factor = 25.0 * min(1.0, win_moon_sep / 120.0)
                if win_moon_sep < 30:
                    moon_factor -= 20.0 * ((30.0 - win_moon_sep) / 30.0) * (moon_illum_pct / 100.0)
                if is_emission:
                    moon_factor += 8.0 * (moon_illum_pct / 100.0)

            floor_for_slot = east_floor_deg(mid_az) if aspect == "east" else WEST_MIN_ALT
            south_penalty = -6.0 if (aspect == "east" and mid_az > 145.0) else 0.0
            visibility_score = (
                min(35.0, max(0.0, (peak_alt - floor_for_slot) * 0.9))
                + min(15.0, slot_hours * 6.0)
                + moon_factor
                + 15.0 * (1.0 - win_cloud_pct / 100.0)
                + south_penalty
            )
            beauty_pts = beauty * 2.5 + framing_pts
            rank_score = visibility_score + beauty_pts

            bucket_candidates[bucket_key].append(
                {
                    "rank_score": rank_score,
                    "min_sim_sep": min_sim_sep,
                    "catalog_id": spec["catalog_id"],
                    "data": {
                        "name": spec["name"],
                        "catalog_id": spec["catalog_id"],
                        "category": spec["category"],
                        "size_arcmin": f"{spec['size_arcmin'][0]}'x{spec['size_arcmin'][1]}'",
                        "magnitude": spec["magnitude"],
                        "beauty_score": int(beauty),
                        "visibility_score": round(visibility_score),
                        "aspect": "East" if aspect == "east" else "West",
                        "session": "Prime (<10:30 PM)" if session_kind == "prime" else "Late (10:30 PM+)",
                        "azimuth_deg": round(mid_az),
                        "compass": compass_dir(mid_az),
                        "recommended_filter": recommended_filter(spec["category"]),
                        "starting_point": spec["starting_point"],
                        "mosaic_recommended": mosaic_rec,
                        "mosaic_label": mosaic_label,
                        "rise_above_min": format_hm(dark_times[slot_idx[0]], evening_date),
                        "set_below_min": format_hm(dark_times[slot_idx[-1]] + timedelta(minutes=5), evening_date),
                        "peak_alt_deg": round(peak_alt, 1),
                        "peak_time": format_hm(peak_dt, evening_date),
                        "best_window": f"{format_hm(win_start_dt)} – {format_hm(win_end_dt)}",
                        "best_window_start_iso": win_start_dt.isoformat(),
                        "best_window_end_iso": win_end_dt.isoformat(),
                        "window_cloud_pct": win_cloud_pct,
                        "moon_separation_deg": win_moon_sep,
                        "dark_hours_above_min": round(slot_hours, 1),
                    },
                }
            )

    target_groups: dict[str, list[dict[str, Any]]] = {}
    used_ids: set[str] = set()
    all_selected: list[dict[str, Any]] = []

    for bucket_key, _, _, quota in BUCKET_QUOTAS:
        cands = sorted(bucket_candidates[bucket_key], key=lambda item: item["rank_score"], reverse=True)
        picked: list[dict[str, Any]] = []
        for c in cands:
            if c["catalog_id"] in used_ids:
                continue
            picked.append(c)
            used_ids.add(c["catalog_id"])
            if len(picked) >= quota:
                break
        target_groups[bucket_key] = [c["data"] for c in picked]
        all_selected.extend(picked)

    all_selected.sort(key=lambda item: item["rank_score"], reverse=True)
    top_targets = [c["data"] for c in all_selected[:3]]
    top_sim_sep = all_selected[0]["min_sim_sep"] if all_selected else None
    return top_targets, target_groups, top_sim_sep


def apply_sky_gate(raw_score: int, eff_cloud: float, peak_rain_prob: float) -> tuple[int, int, str | None]:
    cap = 100
    reasons: list[str] = []
    if eff_cloud >= 70.0:
        c_cap = int(round(38.0 * (((100.0 - eff_cloud) / 30.0) ** 1.1)))
        cap = min(cap, c_cap)
        reasons.append(f"{round(eff_cloud)}% cloud")
    elif eff_cloud >= 55.0:
        c_cap = int(round(59.0 - ((eff_cloud - 55.0) / 15.0) * 19.0))
        cap = min(cap, c_cap)
        reasons.append(f"{round(eff_cloud)}% cloud")

    if peak_rain_prob >= 50.0:
        cap = min(cap, 30)
        reasons.append(f"{round(peak_rain_prob)}% rain")
    elif peak_rain_prob >= 25.0:
        cap = min(cap, 52)
        reasons.append(f"{round(peak_rain_prob)}% rain")

    final_score = max(0, min(raw_score, cap))
    penalty = raw_score - final_score
    reason = f"Capped ({' + '.join(reasons)})" if penalty > 0 else None
    return final_score, penalty, reason


def score_deep_sky(
    dark_weather: WeatherSummary,
    dark_hours: float,
    moon_illum_pct: float,
    moon_dark_up_hours: float,
    top_target_sep_deg: float | None,
) -> dict[str, Any]:
    cloud_pts = int(round(40.0 * clamp((80.0 - dark_weather.effective_cloud) / 80.0, 0.0, 1.0)))

    if moon_dark_up_hours <= 0.0:
        moon_pts = 25
    else:
        up_frac = clamp(moon_dark_up_hours / max(dark_hours, 0.1), 0.0, 1.0)
        illum_frac = clamp(moon_illum_pct / 100.0, 0.0, 1.0)
        base_penalty = 25.0 * (illum_frac ** 0.75) * (up_frac ** 0.85)
        prox_penalty = (
            5.0 * clamp((30.0 - top_target_sep_deg) / 30.0, 0.0, 1.0)
            if top_target_sep_deg is not None
            else 0.0
        )
        moon_pts = int(round(clamp(25.0 - base_penalty - prox_penalty, 0.0, 25.0)))

    darkness_pts = int(round(15.0 * clamp(dark_hours / 5.5, 0.0, 1.0)))
    dew_pts = int(round(10.0 * clamp((dark_weather.dew_spread_c - 1.5) / (5.0 - 1.5), 0.0, 1.0)))
    wind_pts = int(round(10.0 * clamp((30.0 - dark_weather.wind_kmh) / (30.0 - 10.0), 0.0, 1.0)))

    subscores = {
        "cloud": cloud_pts,
        "moon": moon_pts,
        "darkness": darkness_pts,
        "dew": dew_pts,
        "wind": wind_pts,
    }
    raw_total = sum(subscores.values())
    final_score, gate_penalty, gate_reason = apply_sky_gate(
        raw_total, dark_weather.effective_cloud, dark_weather.peak_rain_prob
    )
    return {
        "score": final_score,
        "raw_score": raw_total,
        "gate_penalty": gate_penalty,
        "gate_reason": gate_reason,
        "subscores": subscores,
    }


def score_lunar(
    lunar_weather: WeatherSummary,
    illum_pct: float,
    diam_arcmin: float,
    eve_peak_alt: float,
    eve_hours_above: float,
) -> dict[str, Any]:
    if illum_pct < 10.0:
        base_phase = 5.0 * (illum_pct / 10.0)
    elif illum_pct < 40.0:
        base_phase = 5.0 + 21.0 * ((illum_pct - 10.0) / 30.0)
    elif illum_pct < 75.0:
        base_phase = 26.0 + 12.0 * ((illum_pct - 40.0) / 35.0)
    elif illum_pct <= 92.0:
        base_phase = 38.0
    else:
        base_phase = 38.0 - 5.0 * ((illum_pct - 92.0) / 8.0)

    perigee_bonus = (
        2.0 * clamp((diam_arcmin - 32.5) / 1.3, 0.0, 1.0) * clamp(illum_pct / 10.0, 0.0, 1.0)
        if diam_arcmin > 32.5
        else 0.0
    )
    phase_relief_pts = int(round(clamp(base_phase + perigee_bonus, 0.0, 40.0)))

    if eve_peak_alt <= 0.0:
        alt_dur_pts = 0
    elif eve_peak_alt < MIN_ALTITUDE:
        alt_dur_pts = int(round(5.0 * (eve_peak_alt / MIN_ALTITUDE)))
    else:
        dur_pts = 18.0 * clamp(eve_hours_above / 4.0, 0.0, 1.0)
        alt_pts = 4.0 + 8.0 * clamp((eve_peak_alt - MIN_ALTITUDE) / (70.0 - MIN_ALTITUDE), 0.0, 1.0)
        alt_dur_pts = int(round(clamp(dur_pts + alt_pts, 0.0, 30.0)))

    cloud_pts = int(round(20.0 * clamp((80.0 - lunar_weather.lunar_effective_cloud) / 80.0, 0.0, 1.0)))

    wind_half = 5.0 * clamp((30.0 - lunar_weather.wind_kmh) / 20.0, 0.0, 1.0)
    dew_half = 5.0 * clamp((lunar_weather.dew_spread_c - 1.5) / 3.5, 0.0, 1.0)
    steadiness_pts = int(round(clamp(wind_half + dew_half, 0.0, 10.0)))

    subscores = {
        "phase_relief": phase_relief_pts,
        "altitude_duration": alt_dur_pts,
        "cloud": cloud_pts,
        "steadiness": steadiness_pts,
    }
    raw_total = sum(subscores.values())
    final_score, gate_penalty, gate_reason = apply_sky_gate(
        raw_total, lunar_weather.lunar_effective_cloud, lunar_weather.peak_rain_prob
    )
    return {
        "score": final_score,
        "raw_score": raw_total,
        "gate_penalty": gate_penalty,
        "gate_reason": gate_reason,
        "subscores": subscores,
    }


def build_hourly_strip(
    weather_records: list[dict[str, Any]],
    naut_start: datetime,
    naut_end: datetime,
    astro_start: datetime,
    astro_end: datetime,
) -> list[dict[str, Any]]:
    win_start = naut_start - timedelta(minutes=30)
    win_end = naut_end + timedelta(minutes=30)
    out: list[dict[str, Any]] = []
    for rec in weather_records:
        dt = rec["dt"]
        if win_start <= dt <= win_end:
            out.append(
                {
                    "hour": dt.strftime("%H"),
                    "time": dt.strftime("%H:%M"),
                    "eff_cloud_pct": round(rec["eff_cloud"]),
                    "low_pct": round(rec["low"]),
                    "mid_pct": round(rec["mid"]),
                    "high_pct": round(rec["high"]),
                    "rain_prob_pct": round(rec["rain_prob"]),
                    "is_dark": bool(astro_start <= dt <= astro_end),
                }
            )
    return out


def build_forecast() -> dict[str, Any]:
    now_brisbane = datetime.now(BRISBANE_TZ)
    today = now_brisbane.date()
    weather_records = fetch_open_meteo()
    comets = fetch_bright_comets()

    nights: list[dict[str, Any]] = []
    for day_offset in range(7):
        evening_date = today + timedelta(days=day_offset)
        sun_win = compute_sun_windows(evening_date)
        moon_info = compute_moon_details(
            evening_date,
            sun_win["sunset"],
            sun_win["sunrise"],
            sun_win["astro_start"],
            sun_win["astro_end"],
        )

        dark_weather = summarize_weather(weather_records, sun_win["astro_start"], sun_win["astro_end"])
        lunar_weather = summarize_weather(
            weather_records, moon_info["lunar_win_start"], moon_info["lunar_win_end"]
        )

        top_targets, target_groups, top_sim_sep = evaluate_targets(
            evening_date,
            sun_win["astro_start"],
            sun_win["astro_end"],
            moon_info["illum_pct"],
            weather_records,
        )
        transients = (
            evaluate_transients(
                evening_date,
                sun_win["astro_start"],
                sun_win["astro_end"],
                moon_info["illum_pct"],
                comets,
            )
            if day_offset == 0
            else []
        )

        deep_sky = score_deep_sky(
            dark_weather,
            sun_win["dark_hours"],
            moon_info["illum_pct"],
            moon_info["dark_up_hours"],
            top_sim_sep,
        )
        lunar = score_lunar(
            lunar_weather,
            moon_info["illum_pct"],
            moon_info["diam_arcmin"],
            moon_info["evening_peak_alt"],
            moon_info["evening_hours_above"],
        )

        pivot_to_moon = (deep_sky["score"] < 60) and (lunar["score"] >= 70)
        include_lunar_target = (lunar["score"] >= 50) or pivot_to_moon

        defogger_alert = dark_weather.dew_spread_c < 3.0
        if dark_weather.dew_spread_c < 3.0:
            dew_risk = "High"
        elif dark_weather.dew_spread_c < 5.0:
            dew_risk = "Moderate"
        else:
            dew_risk = "Low"

        model_disagreement = dark_weather.model_spread_pct >= 40
        sorted_models = sorted(dark_weather.per_model_cloud.items(), key=lambda kv: kv[1])
        model_breakdown_text = " · ".join(f"{lbl} {val}%" for lbl, val in sorted_models)
        model_disagreement_message = (
            f"Model Disagreement (±{dark_weather.model_spread_pct}%)"
            if model_disagreement
            else None
        )

        rain_alert = dark_weather.peak_rain_prob >= 25.0
        rain_message = (
            f"Rain Risk ({round(dark_weather.peak_rain_prob)}%)"
            if rain_alert
            else None
        )

        hourly_sky = build_hourly_strip(
            weather_records,
            sun_win["naut_start"],
            sun_win["naut_end"],
            sun_win["astro_start"],
            sun_win["astro_end"],
        )

        lunar_target = None
        if day_offset == 0 and include_lunar_target:
            lunar_target = {
                "name": f"The Moon ({moon_info['phase_name']})",
                "moonrise": format_hm(moon_info["moonrise"], evening_date),
                "moonset": format_hm(moon_info["moonset"], evening_date),
                "peak_alt_deg": moon_info["lunar_peak_alt"],
                "peak_time": format_hm(moon_info["lunar_peak_time"], evening_date),
                "best_window": (
                    f"{format_hm(moon_info['lunar_win_start'])} – "
                    f"{format_hm(moon_info['lunar_win_end'])}"
                ),
                "terminator_highlights": moon_info["terminator_features"],
                "starting_point": (
                    "Starting point: Video / Lucky Imaging mode (4K 30fps, 1000–2000 frames) · "
                    "Shutter 1/500s–1/1000s · Gain 0–10 · Astro (VIS)"
                ),
            }

        nights.append(
            {
                "date": evening_date.isoformat(),
                "day_of_week": evening_date.strftime("%A"),
                "short_label": "Tonight" if day_offset == 0 else evening_date.strftime("%a %d %b"),
                "display_date": evening_date.strftime("%a, %d %b %Y"),
                "is_tonight": day_offset == 0,
                "deep_sky": deep_sky,
                "lunar": lunar,
                "pivot_to_moon": pivot_to_moon,
                "defogger_alert": defogger_alert,
                "defogger_message": "Enable DWARF 3 Lens Defogger" if defogger_alert else None,
                "rain_alert": rain_alert,
                "rain_message": rain_message,
                "model_disagreement": model_disagreement,
                "model_disagreement_message": model_disagreement_message,
                "model_spread_pct": dark_weather.model_spread_pct,
                "model_breakdown_text": model_breakdown_text,
                "per_model_cloud": dark_weather.per_model_cloud,
                "hourly_sky": hourly_sky,
                "twilight": {
                    "sunset": format_hm(sun_win["sunset"], evening_date),
                    "sunrise": format_hm(sun_win["sunrise"], evening_date),
                    "nautical_start": format_hm(sun_win["naut_start"], evening_date),
                    "nautical_end": format_hm(sun_win["naut_end"], evening_date),
                    "astro_start": format_hm(sun_win["astro_start"], evening_date),
                    "astro_end": format_hm(sun_win["astro_end"], evening_date),
                    "astro_start_iso": sun_win["astro_start"].isoformat(),
                    "astro_end_iso": sun_win["astro_end"].isoformat(),
                    "dark_hours": round(sun_win["dark_hours"], 1),
                },
                "moon": {
                    "moonrise": format_hm(moon_info["moonrise"], evening_date),
                    "moonset": format_hm(moon_info["moonset"], evening_date),
                    "moonrise_iso": moon_info["moonrise"].isoformat(),
                    "moonset_iso": moon_info["moonset"].isoformat(),
                    "illumination_pct": moon_info["illum_pct"],
                    "apparent_diameter_arcmin": moon_info["diam_arcmin"],
                    "phase_name": moon_info["phase_name"],
                    "age_days": moon_info["age_days"],
                    "dark_up_hours": round(moon_info["dark_up_hours"], 1),
                    "evening_peak_alt_deg": round(moon_info["evening_peak_alt"], 1),
                },
                "weather_dark": {
                    "effective_cloud_pct": round(dark_weather.effective_cloud),
                    "total_cloud_pct": round(dark_weather.total_cloud),
                    "cloud_low_pct": round(dark_weather.cloud_low),
                    "cloud_mid_pct": round(dark_weather.cloud_mid),
                    "cloud_high_pct": round(dark_weather.cloud_high),
                    "temp_c": round(dark_weather.temp_c, 1),
                    "dew_point_c": round(dark_weather.dew_point_c, 1),
                    "dew_spread_c": round(dark_weather.dew_spread_c, 1),
                    "dew_risk": dew_risk,
                    "humidity_pct": round(dark_weather.humidity_pct),
                    "wind_kmh": round(dark_weather.wind_kmh, 1),
                    "peak_rain_prob_pct": round(dark_weather.peak_rain_prob),
                    "mean_rain_prob_pct": round(dark_weather.mean_rain_prob),
                },
                "weather_lunar": {
                    "effective_cloud_pct": round(lunar_weather.lunar_effective_cloud),
                    "dew_spread_c": round(lunar_weather.dew_spread_c, 1),
                    "wind_kmh": round(lunar_weather.wind_kmh, 1),
                    "peak_rain_prob_pct": round(lunar_weather.peak_rain_prob),
                },
                "targets": top_targets if day_offset == 0 else [],
                "target_groups": target_groups if day_offset == 0 else None,
                "transients": transients,
                "lunar_target": lunar_target,
            }
        )

    return {
        "location": {
            "name": LOCATION_NAME,
            "latitude": LATITUDE,
            "longitude": LONGITUDE,
            "elevation_m": ELEVATION_M,
            "timezone": TIMEZONE,
            "timezone_label": "AEST (UTC+10)",
        },
        "hardware": {
            "telescope": "DWARFLAB DWARF 3",
            "aperture_mm": 35,
            "focal_length_mm": 150,
            "focal_ratio": "f/4.3",
            "sensor": "Sony IMX678",
            "fov_deg": "2.93° × 1.65°",
            "fov_arcmin": f"{DWARF3_FOV_MAJOR_ARCMIN}' × {DWARF3_FOV_MINOR_ARCMIN}'",
            "mosaic_threshold_pct": round(MOSAIC_FILL_THRESHOLD * 100),
        },
        "min_altitude_deg": MIN_ALTITUDE,
        "generated_at_iso": now_brisbane.isoformat(),
        "generated_at_display": now_brisbane.strftime("%a %d %b %Y, %H:%M AEST"),
        "nights": nights,
    }


def main() -> None:
    forecast = build_forecast()
    OUTPUT_PATH.write_text(json.dumps(forecast, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {len(forecast['nights'])} nights to {OUTPUT_PATH} ({forecast['generated_at_display']})")


if __name__ == "__main__":
    main()
