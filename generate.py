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

MIN_ALTITUDE = 30  # Minimum target altitude in degrees to clear rooftops, trees & low atmosphere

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
OUTPUT_PATH = Path(__file__).resolve().parent / "data.json"

TARGETS: list[dict[str, Any]] = [
    {
        "name": "Orion Nebula",
        "catalog_id": "M42",
        "category": "Emission",
        "ra": "05:35:17",
        "dec": "-05:23:28",
        "size_arcmin": (85, 60),
        "magnitude": 4.0,
        "starting_point": "Starting point: 15s subs · Gain 60 · 45–60 min total",
    },
    {
        "name": "Carina Nebula",
        "catalog_id": "NGC 3372",
        "category": "Emission",
        "ra": "10:45:08",
        "dec": "-59:52:04",
        "size_arcmin": (120, 120),
        "magnitude": 1.0,
        "starting_point": "Starting point: 30s subs · Gain 60 · 90–120 min total",
    },
    {
        "name": "Tarantula Nebula",
        "catalog_id": "NGC 2070",
        "category": "Emission",
        "ra": "05:38:38",
        "dec": "-69:05:42",
        "size_arcmin": (40, 25),
        "magnitude": 8.0,
        "starting_point": "Starting point: 30s subs · Gain 70 · 60–90 min total",
    },
    {
        "name": "Pleiades",
        "catalog_id": "M45",
        "category": "Broadband",
        "ra": "03:47:24",
        "dec": "+24:07:00",
        "size_arcmin": (110, 110),
        "magnitude": 1.6,
        "starting_point": "Starting point: 30s subs · Gain 60 · 90 min total",
    },
    {
        "name": "Omega Centauri",
        "catalog_id": "NGC 5139",
        "category": "Broadband/Cluster",
        "ra": "13:26:47",
        "dec": "-47:28:46",
        "size_arcmin": (36, 36),
        "magnitude": 3.9,
        "starting_point": "Starting point: 15s subs · Gain 60 · 45 min total",
    },
    {
        "name": "47 Tucanae",
        "catalog_id": "NGC 104",
        "category": "Broadband/Cluster",
        "ra": "00:24:05",
        "dec": "-72:04:53",
        "size_arcmin": (31, 31),
        "magnitude": 4.0,
        "starting_point": "Starting point: 15s subs · Gain 60 · 45 min total",
    },
    {
        "name": "Jewel Box",
        "catalog_id": "NGC 4755",
        "category": "Broadband/Cluster",
        "ra": "12:53:37",
        "dec": "-60:21:24",
        "size_arcmin": (10, 10),
        "magnitude": 4.2,
        "starting_point": "Starting point: 15s subs · Gain 60 · 30–45 min total",
    },
    {
        "name": "Lagoon Nebula",
        "catalog_id": "M8",
        "category": "Emission",
        "ra": "18:03:37",
        "dec": "-24:23:12",
        "size_arcmin": (90, 40),
        "magnitude": 6.0,
        "starting_point": "Starting point: 30s subs · Gain 70 · 60–90 min total",
    },
    {
        "name": "Trifid Nebula",
        "catalog_id": "M20",
        "category": "Emission",
        "ra": "18:02:23",
        "dec": "-23:01:48",
        "size_arcmin": (28, 28),
        "magnitude": 6.3,
        "starting_point": "Starting point: 30s subs · Gain 70 · 60–90 min total",
    },
    {
        "name": "Sculptor Galaxy",
        "catalog_id": "NGC 253",
        "category": "Broadband/Galaxy",
        "ra": "00:47:33",
        "dec": "-25:17:18",
        "size_arcmin": (27, 7),
        "magnitude": 7.2,
        "starting_point": "Starting point: 30s subs · Gain 70 · 90–120 min total",
    },
    {
        "name": "Helix Nebula",
        "catalog_id": "NGC 7293",
        "category": "Emission",
        "ra": "22:29:38",
        "dec": "-20:50:14",
        "size_arcmin": (25, 25),
        "magnitude": 7.6,
        "starting_point": "Starting point: 60s subs · Gain 80 · 90–120 min total",
    },
    {
        "name": "Centaurus A",
        "catalog_id": "NGC 5128",
        "category": "Broadband/Galaxy",
        "ra": "13:25:28",
        "dec": "-43:01:09",
        "size_arcmin": (25, 20),
        "magnitude": 6.8,
        "starting_point": "Starting point: 30s subs · Gain 70 · 90–120 min total",
    },
    {
        "name": "Statue of Liberty Nebula",
        "catalog_id": "NGC 3576",
        "category": "Emission",
        "ra": "11:11:53",
        "dec": "-61:18:47",
        "size_arcmin": (25, 20),
        "magnitude": 9.1,
        "starting_point": "Starting point: 60s subs · Gain 80 · 90–120 min total",
    },
    {
        "name": "Running Chicken Nebula",
        "catalog_id": "IC 2944",
        "category": "Emission",
        "ra": "11:38:20",
        "dec": "-63:22:22",
        "size_arcmin": (75, 50),
        "magnitude": 4.5,
        "starting_point": "Starting point: 30s subs · Gain 70 · 60–90 min total",
    },
    {
        "name": "Rosette Nebula",
        "catalog_id": "NGC 2237",
        "category": "Emission",
        "ra": "06:31:55",
        "dec": "+04:56:34",
        "size_arcmin": (80, 80),
        "magnitude": 9.0,
        "starting_point": "Starting point: 60s subs · Gain 80 · 90–120 min total",
    },
    {
        "name": "Flame & Horsehead Region",
        "catalog_id": "NGC 2024",
        "category": "Emission",
        "ra": "05:41:43",
        "dec": "-01:51:00",
        "size_arcmin": (60, 45),
        "magnitude": 7.2,
        "starting_point": "Starting point: 60s subs · Gain 80 · 90–120 min total",
    },
    {
        "name": "Eagle Nebula",
        "catalog_id": "M16",
        "category": "Emission",
        "ra": "18:18:48",
        "dec": "-13:48:24",
        "size_arcmin": (35, 28),
        "magnitude": 6.0,
        "starting_point": "Starting point: 30s subs · Gain 70 · 60–90 min total",
    },
    {
        "name": "Southern Pinwheel Galaxy",
        "catalog_id": "M83",
        "category": "Broadband/Galaxy",
        "ra": "13:37:01",
        "dec": "-29:51:56",
        "size_arcmin": (13, 12),
        "magnitude": 7.5,
        "starting_point": "Starting point: 30s subs · Gain 70 · 90–120 min total",
    },
]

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
    cloud_low: float
    cloud_mid: float
    cloud_high: float
    temp_c: float
    dew_point_c: float
    dew_spread_c: float
    humidity_pct: float
    wind_kmh: float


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


def fetch_open_meteo() -> list[dict[str, Any]]:
    params = {
        "latitude": LATITUDE,
        "longitude": LONGITUDE,
        "hourly": ",".join(
            [
                "cloudcover_low",
                "cloudcover_mid",
                "cloudcover_high",
                "temperature_2m",
                "dew_point_2m",
                "relative_humidity_2m",
                "wind_speed_10m",
            ]
        ),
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
    for idx, t_str in enumerate(times):
        dt = datetime.fromisoformat(t_str).replace(tzinfo=BRISBANE_TZ)
        low = float(hourly["cloudcover_low"][idx] or 0.0)
        mid = float(hourly["cloudcover_mid"][idx] or 0.0)
        high = float(hourly["cloudcover_high"][idx] or 0.0)
        temp = float(hourly["temperature_2m"][idx])
        dew = float(hourly["dew_point_2m"][idx])
        rh = float(hourly["relative_humidity_2m"][idx] or 0.0)
        wind = float(hourly["wind_speed_10m"][idx] or 0.0)
        eff_cloud = min(100.0, (2.0 * low + 1.5 * mid + 1.0 * high) / 4.5)
        records.append(
            {
                "dt": dt,
                "eff_cloud": eff_cloud,
                "low": low,
                "mid": mid,
                "high": high,
                "temp": temp,
                "dew": dew,
                "spread": temp - dew,
                "rh": rh,
                "wind": wind,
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

    temp_c = avg("temp")
    dew_c = avg("dew")
    return WeatherSummary(
        effective_cloud=avg("eff_cloud"),
        cloud_low=avg("low"),
        cloud_mid=avg("mid"),
        cloud_high=avg("high"),
        temp_c=temp_c,
        dew_point_c=dew_c,
        dew_spread_c=temp_c - dew_c,
        humidity_pct=avg("rh"),
        wind_kmh=avg("wind"),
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
) -> tuple[list[dict[str, Any]], float | None]:
    if astro_end <= astro_start:
        return [], None

    obs = make_observer(horizon_deg="0", pressure=1010.0)
    moon = ephem.Moon()
    dark_times = sample_times(astro_start, astro_end, step_minutes=5)

    # Precompute Moon altitudes and objects at each dark sample
    dark_moon_alt: list[float] = []
    for dt in dark_times:
        obs.date = to_ephem_date(dt)
        moon.compute(obs)
        dark_moon_alt.append(math.degrees(float(moon.alt)))

    span_start = datetime.combine(evening_date, time(12, 0), tzinfo=BRISBANE_TZ) - timedelta(hours=6)
    span_end = span_start + timedelta(hours=36)
    span_times = sample_times(span_start, span_end, step_minutes=5)

    candidates: list[dict[str, Any]] = []
    for spec in TARGETS:
        body = ephem.FixedBody()
        body._ra = spec["ra"]
        body._dec = spec["dec"]
        body._epoch = ephem.J2000

        dark_alts: list[float] = []
        dark_seps: list[float] = []
        for dt in dark_times:
            obs.date = to_ephem_date(dt)
            body.compute(obs)
            moon.compute(obs)
            dark_alts.append(math.degrees(float(body.alt)))
            dark_seps.append(math.degrees(float(ephem.separation(moon, body))))

        above_idx = [i for i, a in enumerate(dark_alts) if a >= MIN_ALTITUDE]
        dark_above_hours = len(above_idx) * (5.0 / 60.0)
        if dark_above_hours < 1.0:
            continue

        peak_idx = max(above_idx, key=lambda i: dark_alts[i])
        peak_alt = dark_alts[peak_idx]
        peak_dt = dark_times[peak_idx]

        # Best contiguous dark window up to 3h (36 samples) within contiguous above-MIN_ALTITUDE runs
        runs: list[list[int]] = []
        for idx in above_idx:
            if not runs or idx != runs[-1][-1] + 1:
                runs.append([idx])
            else:
                runs[-1].append(idx)
        longest_run = max(runs, key=len)
        win_len = min(len(longest_run), 36)
        best_slice = longest_run[:win_len]
        best_score = -1e9
        for start_pos in range(len(longest_run) - win_len + 1):
            sl = longest_run[start_pos : start_pos + win_len]
            val = sum(
                dark_alts[i] - (12.0 * (moon_illum_pct / 100.0) if dark_moon_alt[i] > 0.0 else 0.0)
                for i in sl
            )
            if val > best_score:
                best_score = val
                best_slice = sl

        win_start_dt = dark_times[best_slice[0]]
        win_end_dt = dark_times[best_slice[-1]] + timedelta(minutes=5)
        win_mid_idx = best_slice[len(best_slice) // 2]
        win_moon_sep = round(dark_seps[win_mid_idx])
        moon_up_in_win = any(dark_moon_alt[i] > 0.0 for i in best_slice)

        # Simultaneous-up minimum Moon separation during dark hours (used for top-target penalty)
        sim_seps = [
            dark_seps[i]
            for i in above_idx
            if dark_moon_alt[i] > 0.0
        ]
        min_sim_sep = min(sim_seps) if sim_seps else None

        # Rise & set crossings above MIN_ALTITUDE across the 36h span enclosing peak_dt
        span_alts: list[float] = []
        for dt in span_times:
            obs.date = to_ephem_date(dt)
            body.compute(obs)
            span_alts.append(math.degrees(float(body.alt)))

        center_idx = min(range(len(span_times)), key=lambda i: abs((span_times[i] - peak_dt).total_seconds()))
        left_idx = center_idx
        while left_idx > 0 and span_alts[left_idx - 1] >= MIN_ALTITUDE:
            left_idx -= 1
        right_idx = center_idx
        while right_idx < len(span_times) - 1 and span_alts[right_idx + 1] >= MIN_ALTITUDE:
            right_idx += 1

        if left_idx == 0 and right_idx == len(span_times) - 1:
            rise_dt = None
            set_dt = None
        else:
            rise_dt = (
                refine_crossing(body, obs, span_times[left_idx - 1], span_times[left_idx], rising=True)
                if left_idx > 0
                else span_times[0]
            )
            set_dt = (
                refine_crossing(body, obs, span_times[right_idx], span_times[right_idx + 1], rising=False)
                if right_idx < len(span_times) - 1
                else span_times[-1]
            )

        is_emission = spec["category"].startswith("Emission")
        if not moon_up_in_win:
            moon_factor = 25.0
        else:
            moon_factor = 25.0 * min(1.0, win_moon_sep / 120.0)
            if win_moon_sep < 30:
                moon_factor -= 20.0 * ((30.0 - win_moon_sep) / 30.0) * (moon_illum_pct / 100.0)
            if is_emission:
                moon_factor += 8.0 * (moon_illum_pct / 100.0)

        rank_score = (peak_alt - MIN_ALTITUDE) * 1.2 + min(12.0, dark_above_hours * 4.0) + moon_factor
        mosaic_rec, mosaic_label = evaluate_mosaic(spec["size_arcmin"])

        candidates.append(
            {
                "rank_score": rank_score,
                "min_sim_sep": min_sim_sep,
                "data": {
                    "name": spec["name"],
                    "catalog_id": spec["catalog_id"],
                    "category": spec["category"],
                    "size_arcmin": f"{spec['size_arcmin'][0]}'x{spec['size_arcmin'][1]}'",
                    "magnitude": spec["magnitude"],
                    "recommended_filter": recommended_filter(spec["category"]),
                    "starting_point": spec["starting_point"],
                    "mosaic_recommended": mosaic_rec,
                    "mosaic_label": mosaic_label,
                    "rise_above_min": format_hm(rise_dt, evening_date) if rise_dt else f"Always ≥{MIN_ALTITUDE}°",
                    "set_below_min": format_hm(set_dt, evening_date) if set_dt else f"Always ≥{MIN_ALTITUDE}°",
                    "peak_alt_deg": round(peak_alt, 1),
                    "peak_time": format_hm(peak_dt, evening_date),
                    "best_window": f"{format_hm(win_start_dt)} – {format_hm(win_end_dt)}",
                    "best_window_start_iso": win_start_dt.isoformat(),
                    "best_window_end_iso": win_end_dt.isoformat(),
                    "moon_separation_deg": win_moon_sep,
                    "dark_hours_above_min": round(dark_above_hours, 1),
                },
            }
        )

    candidates.sort(key=lambda item: item["rank_score"], reverse=True)
    top_targets = [c["data"] for c in candidates[:3]]
    top_sim_sep = candidates[0]["min_sim_sep"] if candidates else None
    return top_targets, top_sim_sep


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
    total = sum(subscores.values())
    return {"score": total, "subscores": subscores}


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

    cloud_pts = int(round(20.0 * clamp((80.0 - lunar_weather.effective_cloud) / 80.0, 0.0, 1.0)))

    wind_half = 5.0 * clamp((30.0 - lunar_weather.wind_kmh) / 20.0, 0.0, 1.0)
    dew_half = 5.0 * clamp((lunar_weather.dew_spread_c - 1.5) / 3.5, 0.0, 1.0)
    steadiness_pts = int(round(clamp(wind_half + dew_half, 0.0, 10.0)))

    subscores = {
        "phase_relief": phase_relief_pts,
        "altitude_duration": alt_dur_pts,
        "cloud": cloud_pts,
        "steadiness": steadiness_pts,
    }
    total = sum(subscores.values())
    return {"score": total, "subscores": subscores}


def build_forecast() -> dict[str, Any]:
    now_brisbane = datetime.now(BRISBANE_TZ)
    today = now_brisbane.date()
    weather_records = fetch_open_meteo()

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

        top_targets, top_sim_sep = evaluate_targets(
            evening_date,
            sun_win["astro_start"],
            sun_win["astro_end"],
            moon_info["illum_pct"],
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

        lunar_target = None
        if include_lunar_target:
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
                    "cloud_low_pct": round(dark_weather.cloud_low),
                    "cloud_mid_pct": round(dark_weather.cloud_mid),
                    "cloud_high_pct": round(dark_weather.cloud_high),
                    "temp_c": round(dark_weather.temp_c, 1),
                    "dew_point_c": round(dark_weather.dew_point_c, 1),
                    "dew_spread_c": round(dark_weather.dew_spread_c, 1),
                    "dew_risk": dew_risk,
                    "humidity_pct": round(dark_weather.humidity_pct),
                    "wind_kmh": round(dark_weather.wind_kmh, 1),
                },
                "weather_lunar": {
                    "effective_cloud_pct": round(lunar_weather.effective_cloud),
                    "dew_spread_c": round(lunar_weather.dew_spread_c, 1),
                    "wind_kmh": round(lunar_weather.wind_kmh, 1),
                },
                "targets": top_targets,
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
