(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./astronomy.browser.min.js"));
  } else {
    root.Dwarf3Away = factory(root.Astronomy);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Astronomy) {
  "use strict";

  const OPEN_METEO_FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
  const OPEN_METEO_GEOCODE_URL = "https://geocoding-api.open-meteo.com/v1/search";
  const ENSEMBLE_MODELS = [
    ["ecmwf_ifs025", "ECMWF"],
    ["icon_seamless", "ICON"],
    ["gfs_seamless", "GFS"],
    ["jma_seamless", "JMA"],
  ];

  const DWARF3_FOV_MAJOR_ARCMIN = 175.8;
  const DWARF3_FOV_MINOR_ARCMIN = 99.0;
  const MOSAIC_FILL_THRESHOLD = 0.85;
  const MOON_RADIUS_KM = 1737.4;

  const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const WEEKDAYS_LONG = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
  ];
  const MONTHS_SHORT = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  const SEQ_PRESETS = [
    {
      name: "Lake Moogerah, QLD",
      short_name: "Lake Moogerah",
      latitude: -28.0389,
      longitude: 152.5536,
      elevation_m: 155,
      min_altitude_deg: 15,
    },
    {
      name: "Lake Wivenhoe (Logans Inlet), QLD",
      short_name: "Wivenhoe",
      latitude: -27.3195,
      longitude: 152.576,
      elevation_m: 80,
      min_altitude_deg: 15,
    },
    {
      name: "Girraween / Stanthorpe, QLD",
      short_name: "Girraween",
      latitude: -28.8286,
      longitude: 151.9375,
      elevation_m: 860,
      min_altitude_deg: 15,
    },
    {
      name: "Bunya Mountains, QLD",
      short_name: "Bunya Mtns",
      latitude: -26.8839,
      longitude: 151.5983,
      elevation_m: 1030,
      min_altitude_deg: 15,
    },
    {
      name: "North Stradbroke Island, QLD",
      short_name: "Nth Stradbroke",
      latitude: -27.4357,
      longitude: 153.5327,
      elevation_m: 50,
      min_altitude_deg: 15,
    },
  ];

  const LUNAR_TERMINATOR_GUIDE = [
    [0.0, 1.5, ["Thin crescent limb only — wait 24–48h for Mare Crisium relief"]],
    [1.5, 4.0, ["Mare Crisium", "Langrenus & Petavius"]],
    [4.0, 6.5, ["Theophilus, Cyrillus & Catharina", "Posidonius & Atlas"]],
    [6.5, 8.5, ["Montes Apenninus & Rima Hadley", "Ptolemaeus, Alphonsus & Arzachel"]],
    [8.5, 11.5, ["Copernicus & Montes Carpatus", "Clavius & Plato"]],
    [11.5, 13.8, ["Sinus Iridum (Bay of Rainbows)", "Schickard & Aristarchus Plateau"]],
    [13.8, 16.0, ["Tycho & Copernicus ray systems", "Aristarchus & Mare Imbrium albedo contrasts"]],
    [16.0, 19.5, ["Mare Crisium (sunset shadows)", "Langrenus & Cleomedes"]],
    [19.5, 23.0, ["Montes Apenninus & Archimedes", "Rupes Recta (Straight Wall) & Walther"]],
    [23.0, 26.5, ["Copernicus (sunset lighting)", "Kepler, Aristarchus & Oceanus Procellarum"]],
    [26.5, 30.0, ["Grimaldi & Montes Cordillera rim", "Schröter's Valley (waning crescent)"]],
  ];

  const weatherCache = new Map();
  let targetsCache = null;

  function clamp(val, low, high) {
    return Math.max(low, Math.min(high, val));
  }

  function round1(val) {
    return Math.round(val * 10) / 10;
  }

  function parseRaHours(raStr) {
    const parts = String(raStr).trim().split(":").map(Number);
    return (parts[0] || 0) + (parts[1] || 0) / 60 + (parts[2] || 0) / 3600;
  }

  function parseDecDeg(decStr) {
    const trimmed = String(decStr).trim();
    const sign = trimmed.startsWith("-") ? -1 : 1;
    const unsigned = trimmed.replace(/^[+-]/, "");
    const parts = unsigned.split(":").map(Number);
    const mag = (parts[0] || 0) + (parts[1] || 0) / 60 + (parts[2] || 0) / 3600;
    return sign * mag;
  }

  function parseLatLon(input) {
    const text = String(input || "").trim();
    const match = text.match(/^\s*([+-]?\d+(?:\.\d+)?)\s*[,\s]\s*([+-]?\d+(?:\.\d+)?)\s*$/);
    if (!match) {
      return null;
    }
    const lat = Number(match[1]);
    const lon = Number(match[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return null;
    }
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      return null;
    }
    return {
      latitude: Number(lat.toFixed(4)),
      longitude: Number(lon.toFixed(4)),
    };
  }

  function getZonedParts(date, tzName) {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tzName,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    const parts = {};
    for (const p of fmt.formatToParts(date)) {
      if (p.type !== "literal") {
        parts[p.type] = Number(p.value);
      }
    }
    return {
      year: parts.year,
      month: parts.month,
      day: parts.day,
      hour: parts.hour % 24,
      minute: parts.minute,
      second: parts.second,
    };
  }

  function zonedTimeToUtc(year, month, day, hour, minute, tzName) {
    const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
    let guessMs = targetAsUtc;
    for (let pass = 0; pass < 2; pass += 1) {
      const p = getZonedParts(new Date(guessMs), tzName);
      const gotAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
      guessMs += targetAsUtc - gotAsUtc;
    }
    return new Date(guessMs);
  }

  function formatYmd(year, month, day) {
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  function addDaysYmd(ymdStr, deltaDays) {
    const [y, m, d] = ymdStr.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    const year = dt.getUTCFullYear();
    const month = dt.getUTCMonth() + 1;
    const day = dt.getUTCDate();
    return { year, month, day, str: formatYmd(year, month, day) };
  }

  function getLocalDateStr(date, tzName) {
    const p = getZonedParts(date, tzName);
    return formatYmd(p.year, p.month, p.day);
  }

  function formatHm(date, tzName, baseDateStr) {
    if (!date) {
      return "N/A";
    }
    const p = getZonedParts(date, tzName);
    const hm = `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`;
    const localStr = formatYmd(p.year, p.month, p.day);
    if (baseDateStr && localStr > baseDateStr) {
      return `${hm} (+1d)`;
    }
    return hm;
  }

  function formatIsoWithOffset(date, tzName) {
    if (!date) {
      return null;
    }
    const p = getZonedParts(date, tzName);
    const wallUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const offsetMin = Math.round((wallUtcMs - date.getTime()) / 60000);
    const sign = offsetMin >= 0 ? "+" : "-";
    const absMin = Math.abs(offsetMin);
    const offH = String(Math.floor(absMin / 60)).padStart(2, "0");
    const offM = String(absMin % 60).padStart(2, "0");
    return (
      `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}` +
      `T${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}:${String(p.second).padStart(2, "0")}` +
      `${sign}${offH}:${offM}`
    );
  }

  function formatDisplayDateInfo(ymdStr) {
    const [y, m, d] = ymdStr.split("-").map(Number);
    const utcDay = new Date(Date.UTC(y, m - 1, d));
    const wd = utcDay.getUTCDay();
    const dd = String(d).padStart(2, "0");
    const mon = MONTHS_SHORT[m - 1];
    return {
      day_of_week: WEEKDAYS_LONG[wd],
      short_date: `${WEEKDAYS_SHORT[wd]} ${dd} ${mon}`,
      display_date: `${WEEKDAYS_SHORT[wd]}, ${dd} ${mon} ${y}`,
    };
  }

  function formatTimezoneLabel(tzName, utcOffsetSeconds) {
    if (tzName === "Australia/Brisbane") {
      return "AEST (UTC+10)";
    }
    const sign = utcOffsetSeconds >= 0 ? "+" : "-";
    const absMin = Math.round(Math.abs(utcOffsetSeconds) / 60);
    const hh = Math.floor(absMin / 60);
    const mm = absMin % 60;
    const utcTag = mm > 0 ? `UTC${sign}${hh}:${String(mm).padStart(2, "0")}` : `UTC${sign}${hh}`;
    return `${tzName} (${utcTag})`;
  }

  function formatGeneratedDisplay(date, tzName, tzAbbrev) {
    const p = getZonedParts(date, tzName);
    const utcDay = new Date(Date.UTC(p.year, p.month - 1, p.day));
    const wd = WEEKDAYS_SHORT[utcDay.getUTCDay()];
    const dd = String(p.day).padStart(2, "0");
    const mon = MONTHS_SHORT[p.month - 1];
    const hh = String(p.hour).padStart(2, "0");
    const mm = String(p.minute).padStart(2, "0");
    const zoneTag = tzName === "Australia/Brisbane" ? "AEST" : (tzAbbrev || tzName);
    return `${wd} ${dd} ${mon} ${p.year}, ${hh}:${mm} ${zoneTag}`;
  }

  function evaluateMosaic(sizeArcmin) {
    const w = sizeArcmin[0];
    const h = sizeArcmin[1];
    const major = Math.max(w, h);
    const minor = Math.min(w, h);
    const limitMajor = MOSAIC_FILL_THRESHOLD * DWARF3_FOV_MAJOR_ARCMIN;
    const limitMinor = MOSAIC_FILL_THRESHOLD * DWARF3_FOV_MINOR_ARCMIN;
    if (major <= limitMajor && minor <= limitMinor) {
      return { mosaic_recommended: false, mosaic_label: null };
    }
    const cols = Math.max(2, Math.ceil(major / limitMajor));
    const rows = Math.max(2, Math.ceil(minor / limitMinor));
    return {
      mosaic_recommended: true,
      mosaic_label: `Mosaic recommended (${cols}x${rows})`,
    };
  }

  function recommendedFilter(category) {
    return String(category).startsWith("Emission") ? "Duo-Band" : "Astro (VIS)";
  }

  function computeDsoObstruction(low, mid, high, total = 0.0) {
    const trans =
      (1.0 - 1.0 * (low / 100.0)) *
      (1.0 - 0.95 * (mid / 100.0)) *
      (1.0 - 0.85 * (high / 100.0));
    return Math.min(100.0, Math.max(100.0 * (1.0 - trans), 0.85 * total));
  }

  function computeLunarObstruction(low, mid, high, total = 0.0) {
    const trans =
      (1.0 - 1.0 * (low / 100.0)) *
      (1.0 - 0.85 * (mid / 100.0)) *
      (1.0 - 0.45 * (high / 100.0));
    return Math.min(100.0, Math.max(100.0 * (1.0 - trans), 0.5 * total));
  }

  function blendSortedModels(vals) {
    if (!vals || vals.length === 0) {
      return 0.0;
    }
    const s = vals.slice().sort((a, b) => a - b);
    if (s.length === 4) {
      return 0.1 * s[0] + 0.25 * s[1] + 0.3 * s[2] + 0.35 * s[3];
    }
    if (s.length === 3) {
      return 0.2 * s[0] + 0.35 * s[1] + 0.45 * s[2];
    }
    let acc = 0.0;
    for (const v of s) {
      acc += v;
    }
    return acc / s.length;
  }

  function parseWeatherRecords(payload, tzName) {
    const hourly = payload.hourly;
    const times = hourly.time;
    const records = [];

    function nonNull(varNames, idx) {
      const out = [];
      for (const [modelKey] of ENSEMBLE_MODELS) {
        for (const vName of varNames) {
          const arr = hourly[`${vName}_${modelKey}`];
          if (arr && arr[idx] !== null && arr[idx] !== undefined) {
            out.push(Number(arr[idx]));
            break;
          }
        }
      }
      if (out.length === 0) {
        for (const vName of varNames) {
          const arr = hourly[vName];
          if (arr && arr[idx] !== null && arr[idx] !== undefined) {
            out.push(Number(arr[idx]));
            break;
          }
        }
      }
      return out;
    }

    for (let i = 0; i < times.length; i += 1) {
      const [datePart, timePart] = String(times[i]).split("T");
      const [y, m, d] = datePart.split("-").map(Number);
      const [hh, mm] = timePart.split(":").map(Number);
      const dt = zonedTimeToUtc(y, m, d, hh, mm, tzName);

      const dsoList = [];
      const lunList = [];
      const lowList = [];
      const midList = [];
      const highList = [];
      const totalList = [];
      const perModelDso = {};

      for (const [modelKey, label] of ENSEMBLE_MODELS) {
        const loArr = hourly[`cloud_cover_low_${modelKey}`] || hourly[`cloudcover_low_${modelKey}`];
        const miArr = hourly[`cloud_cover_mid_${modelKey}`] || hourly[`cloudcover_mid_${modelKey}`];
        const hiArr = hourly[`cloud_cover_high_${modelKey}`] || hourly[`cloudcover_high_${modelKey}`];
        const toArr = hourly[`cloud_cover_${modelKey}`] || hourly[`cloudcover_${modelKey}`];
        if (!loArr || !miArr || !hiArr) {
          continue;
        }
        const lo = loArr[i];
        const mi = miArr[i];
        const hi = hiArr[i];
        const to = toArr ? toArr[i] : null;
        if (lo === null || lo === undefined || mi === null || mi === undefined || hi === null || hi === undefined) {
          continue;
        }
        const loF = Number(lo);
        const miF = Number(mi);
        const hiF = Number(hi);
        const toF = to !== null && to !== undefined ? Number(to) : 0.0;
        const dsoVal = computeDsoObstruction(loF, miF, hiF, toF);
        const lunVal = computeLunarObstruction(loF, miF, hiF, toF);
        dsoList.push(dsoVal);
        lunList.push(lunVal);
        lowList.push(loF);
        midList.push(miF);
        highList.push(hiF);
        totalList.push(toF);
        perModelDso[label] = dsoVal;
      }

      if (dsoList.length === 0) {
        const loArr = hourly.cloud_cover_low || hourly.cloudcover_low || [];
        const miArr = hourly.cloud_cover_mid || hourly.cloudcover_mid || [];
        const hiArr = hourly.cloud_cover_high || hourly.cloudcover_high || [];
        const toArr = hourly.cloud_cover || hourly.cloudcover || [];
        const loF = Number(loArr[i] ?? 0);
        const miF = Number(miArr[i] ?? 0);
        const hiF = Number(hiArr[i] ?? 0);
        const toF = Number(toArr[i] ?? 0);
        dsoList.push(computeDsoObstruction(loF, miF, hiF, toF));
        lunList.push(computeLunarObstruction(loF, miF, hiF, toF));
        lowList.push(loF);
        midList.push(miF);
        highList.push(hiF);
        totalList.push(toF);
      }

      const effCloud = blendSortedModels(dsoList);
      const lunarEffCloud = blendSortedModels(lunList);
      const low = blendSortedModels(lowList);
      const mid = blendSortedModels(midList);
      const high = blendSortedModels(highList);
      const totalCloud = blendSortedModels(totalList);

      const temps = nonNull(["temperature_2m"], i);
      const dews = nonNull(["dew_point_2m"], i);
      const rhs = nonNull(["relative_humidity_2m"], i);
      const winds = nonNull(["wind_speed_10m"], i);
      const rains = nonNull(["precipitation_probability"], i);

      const mean = (arr, fallback = 0.0) =>
        arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : fallback;

      const temp = mean(temps, 0.0);
      const dew = mean(dews, 0.0);
      const rh = mean(rhs, 0.0);
      const wind = mean(winds, 0.0);
      const rainProb = mean(rains, 0.0);

      records.push({
        dtMs: dt.getTime(),
        eff_cloud: effCloud,
        lunar_eff_cloud: lunarEffCloud,
        total_cloud: totalCloud,
        low,
        mid,
        high,
        temp,
        dew,
        spread: temp - dew,
        rh,
        wind,
        rain_prob: rainProb,
        per_model_dso: perModelDso,
      });
    }
    return records;
  }

  function summarizeWeather(records, startDt, endDt) {
    const startMs = startDt.getTime();
    const endMs = endDt.getTime();
    const halfHourMs = 30 * 60 * 1000;
    const weighted = [];

    for (const rec of records) {
      const winStart = rec.dtMs - halfHourMs;
      const winEnd = rec.dtMs + halfHourMs;
      const overlap = Math.min(endMs, winEnd) - Math.max(startMs, winStart);
      if (overlap > 0) {
        weighted.push([overlap, rec]);
      }
    }

    if (weighted.length === 0) {
      const midMs = (startMs + endMs) / 2;
      let nearest = records[0];
      let bestDist = Infinity;
      for (const rec of records) {
        const dist = Math.abs(rec.dtMs - midMs);
        if (dist < bestDist) {
          bestDist = dist;
          nearest = rec;
        }
      }
      weighted.push([1, nearest]);
    }

    let totalW = 0;
    for (const [w] of weighted) {
      totalW += w;
    }

    function avg(key) {
      let acc = 0;
      for (const [w, rec] of weighted) {
        acc += w * rec[key];
      }
      return acc / totalW;
    }

    const perModelCloud = {};
    for (const [, label] of ENSEMBLE_MODELS) {
      let mSum = 0;
      let mW = 0;
      for (const [w, rec] of weighted) {
        if (label in rec.per_model_dso) {
          mSum += w * rec.per_model_dso[label];
          mW += w;
        }
      }
      if (mW > 0) {
        perModelCloud[label] = Math.round(mSum / mW);
      }
    }

    const modelVals = Object.values(perModelCloud);
    const modelSpreadPct =
      modelVals.length >= 2 ? Math.max(...modelVals) - Math.min(...modelVals) : 0;

    let peakRainProb = 0.0;
    for (const [, rec] of weighted) {
      if (rec.rain_prob > peakRainProb) {
        peakRainProb = rec.rain_prob;
      }
    }

    const tempC = avg("temp");
    const dewC = avg("dew");
    return {
      effective_cloud: avg("eff_cloud"),
      lunar_effective_cloud: avg("lunar_eff_cloud"),
      total_cloud: avg("total_cloud"),
      cloud_low: avg("low"),
      cloud_mid: avg("mid"),
      cloud_high: avg("high"),
      temp_c: tempC,
      dew_point_c: dewC,
      dew_spread_c: tempC - dewC,
      humidity_pct: avg("rh"),
      wind_kmh: avg("wind"),
      peak_rain_prob: peakRainProb,
      mean_rain_prob: avg("rain_prob"),
      per_model_cloud: perModelCloud,
      model_spread_pct: modelSpreadPct,
    };
  }

  function sampleTimes(startDt, endDt, stepMinutes = 5) {
    const startMs = startDt.getTime();
    const endMs = endDt.getTime();
    if (endMs <= startMs) {
      return [new Date(startMs)];
    }
    const stepMs = stepMinutes * 60 * 1000;
    const out = [];
    for (let t = startMs; t < endMs; t += stepMs) {
      out.push(new Date(t));
    }
    return out.length > 0 ? out : [new Date(startMs)];
  }

  function computeSunWindows(eveningYmd, obs, tzName) {
    const [y, m, d] = eveningYmd.split("-").map(Number);
    const noonUtc = zonedTimeToUtc(y, m, d, 12, 0, tzName);

    const sunsetHit = Astronomy.SearchRiseSet(Astronomy.Body.Sun, obs, -1, noonUtc, 1);
    const sunset = sunsetHit ? sunsetHit.date : noonUtc;
    const sunriseHit = Astronomy.SearchRiseSet(Astronomy.Body.Sun, obs, +1, sunset, 1);
    const sunrise = sunriseHit
      ? sunriseHit.date
      : new Date(sunset.getTime() + 12 * 3600000);

    const nautStartHit = Astronomy.SearchAltitude(Astronomy.Body.Sun, obs, -1, noonUtc, 1, -12);
    const nautStart = nautStartHit ? nautStartHit.date : sunset;
    const nautEndHit = Astronomy.SearchAltitude(Astronomy.Body.Sun, obs, +1, nautStart, 1, -12);
    const nautEnd = nautEndHit ? nautEndHit.date : sunrise;

    const astroStartHit = Astronomy.SearchAltitude(Astronomy.Body.Sun, obs, -1, noonUtc, 1, -18);
    const astroEndHit = astroStartHit
      ? Astronomy.SearchAltitude(Astronomy.Body.Sun, obs, +1, astroStartHit.date, 1, -18)
      : null;

    let astroStart;
    let astroEnd;
    let darkHours;
    let hasAstroDark;

    if (astroStartHit && astroEndHit && astroEndHit.date > astroStartHit.date) {
      astroStart = astroStartHit.date;
      astroEnd = astroEndHit.date;
      darkHours = Math.max(0.0, (astroEnd.getTime() - astroStart.getTime()) / 3600000);
      hasAstroDark = true;
    } else {
      astroStart = nautStart;
      astroEnd = nautEnd;
      darkHours = 0.0;
      hasAstroDark = false;
    }

    return {
      noonUtc,
      sunset,
      sunrise,
      nautStart,
      nautEnd,
      astroStart,
      astroEnd,
      darkHours,
      hasAstroDark,
    };
  }

  function classifyMoonPhase(midDate, illumPct) {
    function minAbsDays(phaseDeg) {
      const prev = Astronomy.SearchMoonPhase(phaseDeg, midDate, -35);
      const next = Astronomy.SearchMoonPhase(phaseDeg, midDate, +35);
      const prevDist = prev ? Math.abs(midDate.getTime() - prev.date.getTime()) / 86400000 : 99;
      const nextDist = next ? Math.abs(next.date.getTime() - midDate.getTime()) / 86400000 : 99;
      return Math.min(prevDist, nextDist);
    }

    const nearTolDays = 0.9;
    if (minAbsDays(0) <= nearTolDays || illumPct < 3.0) {
      return "New Moon";
    }
    if (minAbsDays(180) <= nearTolDays || illumPct > 97.5) {
      return "Full Moon";
    }
    if (minAbsDays(90) <= nearTolDays) {
      return "First Quarter";
    }
    if (minAbsDays(270) <= nearTolDays) {
      return "Last Quarter";
    }

    const nextFull = Astronomy.SearchMoonPhase(180, midDate, +35);
    const nextNew = Astronomy.SearchMoonPhase(0, midDate, +35);
    const waxing =
      nextFull && nextNew ? nextFull.date.getTime() < nextNew.date.getTime() : false;
    if (waxing) {
      return illumPct < 50.0 ? "Waxing Crescent" : "Waxing Gibbous";
    }
    return illumPct >= 50.0 ? "Waning Gibbous" : "Waning Crescent";
  }

  function getTerminatorFeatures(ageDays) {
    for (const [lowAge, highAge, features] of LUNAR_TERMINATOR_GUIDE) {
      if (ageDays >= lowAge && ageDays < highAge) {
        return features;
      }
    }
    return LUNAR_TERMINATOR_GUIDE[LUNAR_TERMINATOR_GUIDE.length - 1][2];
  }

  function getMoonAltitude(obs, dt) {
    const eq = Astronomy.Equator(Astronomy.Body.Moon, dt, obs, true, true);
    const hor = Astronomy.Horizon(dt, obs, eq.ra, eq.dec, "normal");
    return hor.altitude;
  }

  function computeMoonDetails(eveningYmd, sunWin, obs, tzName, minAltitudeDeg) {
    const sunset = sunWin.sunset;
    const sunrise = sunWin.sunrise;
    const astroStart = sunWin.astroStart;
    const astroEnd = sunWin.astroEnd;

    let moonrise = null;
    let moonset = null;

    if (getMoonAltitude(obs, sunset) > 0.0) {
      moonrise = Astronomy.SearchRiseSet(Astronomy.Body.Moon, obs, +1, sunset, -2)?.date ?? null;
      moonset = Astronomy.SearchRiseSet(Astronomy.Body.Moon, obs, -1, sunset, +2)?.date ?? null;
    } else {
      const nextRise = Astronomy.SearchRiseSet(Astronomy.Body.Moon, obs, +1, sunset, +2)?.date ?? null;
      if (nextRise && nextRise < sunrise) {
        moonrise = nextRise;
        moonset = Astronomy.SearchRiseSet(Astronomy.Body.Moon, obs, -1, nextRise, +2)?.date ?? null;
      } else {
        moonrise = Astronomy.SearchRiseSet(Astronomy.Body.Moon, obs, +1, sunset, -2)?.date ?? null;
        moonset = moonrise
          ? (Astronomy.SearchRiseSet(Astronomy.Body.Moon, obs, -1, moonrise, +2)?.date ?? null)
          : null;
      }
    }

    const astroMid = new Date((astroStart.getTime() + astroEnd.getTime()) / 2);
    const illum = Astronomy.Illumination(Astronomy.Body.Moon, astroMid);
    const illumPct = round1(illum.phase_fraction * 100.0);
    const moonEqMid = Astronomy.Equator(Astronomy.Body.Moon, astroMid, obs, true, true);
    const diamArcmin = round1(
      2.0 * Math.asin(MOON_RADIUS_KM / (moonEqMid.dist * Astronomy.KM_PER_AU)) * (180.0 / Math.PI) * 60.0
    );
    const prevNew = Astronomy.SearchMoonPhase(0, astroMid, -35);
    const ageDays = prevNew
      ? round1((astroMid.getTime() - prevNew.date.getTime()) / 86400000)
      : 0.0;
    const phaseName = classifyMoonPhase(astroMid, illumPct);

    const darkSamples = sampleTimes(astroStart, astroEnd, 5);
    let darkUpCount = 0;
    for (const dt of darkSamples) {
      if (getMoonAltitude(obs, dt) > 0.0) {
        darkUpCount += 1;
      }
    }
    const darkUpHours = darkUpCount * (5.0 / 60.0);

    const nextDay = addDaysYmd(eveningYmd, 1);
    const cutoff1am = zonedTimeToUtc(nextDay.year, nextDay.month, nextDay.day, 1, 0, tzName);
    const eveSamples = sampleTimes(sunset, cutoff1am, 5);
    let evePeakDt = eveSamples[0];
    let evePeakAlt = -90.0;
    const eveAbove = [];
    for (const dt of eveSamples) {
      const alt = getMoonAltitude(obs, dt);
      if (alt > evePeakAlt) {
        evePeakAlt = alt;
        evePeakDt = dt;
      }
      if (alt >= minAltitudeDeg) {
        eveAbove.push(dt);
      }
    }
    const eveHoursAbove = eveAbove.length * (5.0 / 60.0);

    let lunarWinStart;
    let lunarWinEnd;
    let winPeakDt;
    let winPeakAlt;

    if (eveAbove.length > 0) {
      lunarWinStart = eveAbove[0];
      lunarWinEnd = new Date(eveAbove[eveAbove.length - 1].getTime() + 5 * 60000);
      winPeakDt = evePeakDt;
      winPeakAlt = evePeakAlt;
    } else {
      const fullSamples = sampleTimes(sunset, sunrise, 5);
      let fullPeakDt = fullSamples[0];
      let fullPeakAlt = -90.0;
      let abovePeakDt = null;
      let abovePeakAlt = -90.0;
      const fullAbove = [];
      for (const dt of fullSamples) {
        const alt = getMoonAltitude(obs, dt);
        if (alt > fullPeakAlt) {
          fullPeakAlt = alt;
          fullPeakDt = dt;
        }
        if (alt >= minAltitudeDeg) {
          fullAbove.push(dt);
          if (alt > abovePeakAlt) {
            abovePeakAlt = alt;
            abovePeakDt = dt;
          }
        }
      }
      if (fullAbove.length > 0) {
        lunarWinStart = fullAbove[0];
        lunarWinEnd = new Date(fullAbove[fullAbove.length - 1].getTime() + 5 * 60000);
        winPeakDt = abovePeakDt;
        winPeakAlt = abovePeakAlt;
      } else {
        lunarWinStart = sunset;
        lunarWinEnd = cutoff1am;
        winPeakDt = fullPeakDt;
        winPeakAlt = fullPeakAlt;
      }
    }

    return {
      moonrise,
      moonset,
      illumPct,
      diamArcmin,
      ageDays,
      phaseName,
      terminatorFeatures: getTerminatorFeatures(ageDays),
      darkUpHours,
      eveningPeakAlt: evePeakAlt,
      eveningHoursAbove: eveHoursAbove,
      lunarWinStart,
      lunarWinEnd,
      lunarPeakAlt: round1(winPeakAlt),
      lunarPeakTime: winPeakDt,
    };
  }

  function refineCrossing(obs, raHours, decDeg, dtA, dtB, rising, minAltitudeDeg) {
    let curMs = dtA.getTime();
    const endMs = dtB.getTime();
    let bestMs = rising ? endMs : curMs;
    while (curMs <= endMs) {
      const dt = new Date(curMs);
      const alt = Astronomy.Horizon(dt, obs, raHours, decDeg, "normal").altitude;
      if (rising && alt >= minAltitudeDeg) {
        return dt;
      }
      if (!rising && alt < minAltitudeDeg) {
        return dt;
      }
      bestMs = curMs;
      curMs += 60000;
    }
    return new Date(bestMs);
  }

  function evaluateTargets(
    eveningYmd,
    noonUtc,
    astroStart,
    astroEnd,
    moonIllumPct,
    obs,
    tzName,
    minAltitudeDeg,
    targets,
    weatherRecords
  ) {
    const bucketQuotas = [
      ["east_prime", "east", "prime", 3],
      ["west_prime", "west", "prime", 2],
      ["east_late", "east", "late", 2],
      ["west_late", "west", "late", 1],
    ];
    const emptyGroups = { east_prime: [], west_prime: [], east_late: [], west_late: [] };
    if (astroEnd <= astroStart) {
      return { topTargets: [], targetGroups: emptyGroups, topSimSep: null };
    }

    const eastFloorDeg = (azDeg) =>
      azDeg <= 135.0 ? minAltitudeDeg : minAltitudeDeg + (45.0 - minAltitudeDeg) * ((azDeg - 135.0) / 45.0);
    const westMinAlt = Math.max(45.0, minAltitudeDeg);
    const isAspectVisible = (altDeg, azDeg, aspect) =>
      aspect === "east"
        ? azDeg >= 0.0 && azDeg < 180.0 && altDeg >= eastFloorDeg(azDeg)
        : azDeg >= 180.0 && azDeg < 360.0 && altDeg >= westMinAlt;
    const compassDir = (azDeg) => {
      const dirs = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
      return dirs[Math.floor((azDeg + 11.25) / 22.5) % 16];
    };
    const framingBonus = (sizeArcmin) => {
      const major = Math.max(sizeArcmin[0], sizeArcmin[1]);
      if (major >= 20 && major <= 150) return 8.0;
      if ((major >= 10 && major < 20) || (major > 150 && major <= 300)) return 4.0;
      return 0.0;
    };

    const lateCutoffMs = localZonedToUtc(eveningYmd, 22, 30, tzName).getTime();
    const darkTimes = sampleTimes(astroStart, astroEnd, 5);
    const astroMid = new Date((astroStart.getTime() + astroEnd.getTime()) / 2);

    const darkMoonAlt = [];
    const darkMoonEq = [];
    const darkCloud = [];
    for (const dt of darkTimes) {
      const mEq = Astronomy.Equator(Astronomy.Body.Moon, dt, obs, true, true);
      const mHor = Astronomy.Horizon(dt, obs, mEq.ra, mEq.dec, "normal");
      darkMoonEq.push(mEq);
      darkMoonAlt.push(mHor.altitude);

      const dtMs = dt.getTime();
      let nearestRec = weatherRecords[0];
      let bestDist = Infinity;
      for (const rec of weatherRecords) {
        const dist = Math.abs(rec.dtMs - dtMs);
        if (dist < bestDist) {
          bestDist = dist;
          nearestRec = rec;
        }
      }
      darkCloud.push(nearestRec ? nearestRec.eff_cloud : 0.0);
    }

    const bucketCandidates = { east_prime: [], west_prime: [], east_late: [], west_late: [] };
    for (const spec of targets) {
      Astronomy.DefineStar(
        Astronomy.Body.Star1,
        parseRaHours(spec.ra),
        parseDecDeg(spec.dec),
        1000
      );
      const starEq = Astronomy.Equator(Astronomy.Body.Star1, astroMid, obs, true, true);

      const darkAlts = [];
      const darkAzs = [];
      const darkSeps = [];
      for (let i = 0; i < darkTimes.length; i += 1) {
        const hor = Astronomy.Horizon(darkTimes[i], obs, starEq.ra, starEq.dec, "normal");
        darkAlts.push(hor.altitude);
        darkAzs.push(hor.azimuth);
        darkSeps.push(Astronomy.AngleBetween(darkMoonEq[i].vec, starEq.vec));
      }

      const beauty = Number(spec.beauty_score || 7);
      const fBonus = framingBonus(spec.size_arcmin);
      const mosaic = evaluateMosaic(spec.size_arcmin);
      const isEmission = String(spec.category || "").startsWith("Emission");

      for (const [bucketKey, aspect, sessionKind] of bucketQuotas) {
        const slotIdx = [];
        for (let i = 0; i < darkTimes.length; i += 1) {
          const tMs = darkTimes[i].getTime();
          const inSession = sessionKind === "prime" ? tMs < lateCutoffMs : tMs >= lateCutoffMs;
          if (inSession && isAspectVisible(darkAlts[i], darkAzs[i], aspect)) {
            slotIdx.push(i);
          }
        }
        const slotHours = slotIdx.length * (5.0 / 60.0);
        if (slotHours < 0.5) continue;

        const runs = [];
        for (const idx of slotIdx) {
          if (runs.length === 0 || idx !== runs[runs.length - 1][runs[runs.length - 1].length - 1] + 1) {
            runs.push([idx]);
          } else {
            runs[runs.length - 1].push(idx);
          }
        }
        let longestRun = runs[0];
        for (const r of runs) {
          if (r.length > longestRun.length) longestRun = r;
        }
        if (longestRun.length < 6) continue;

        const winLen = Math.min(longestRun.length, 36);
        let bestSlice = longestRun.slice(0, winLen);
        let bestWinVal = -1e9;
        for (let startPos = 0; startPos <= longestRun.length - winLen; startPos += 1) {
          const sl = longestRun.slice(startPos, startPos + winLen);
          let val = 0;
          for (const i of sl) {
            val +=
              darkAlts[i] -
              (darkMoonAlt[i] > 0.0 ? 12.0 * (moonIllumPct / 100.0) : 0.0) -
              0.45 * darkCloud[i];
          }
          if (val > bestWinVal) {
            bestWinVal = val;
            bestSlice = sl;
          }
        }

        const winStartDt = darkTimes[bestSlice[0]];
        const winEndDt = new Date(darkTimes[bestSlice[bestSlice.length - 1]].getTime() + 5 * 60000);
        const winMidIdx = bestSlice[Math.floor(bestSlice.length / 2)];
        const winMoonSep = Math.round(darkSeps[winMidIdx]);

        let cloudSum = 0;
        let moonUpInWin = false;
        for (const i of bestSlice) {
          cloudSum += darkCloud[i];
          if (darkMoonAlt[i] > 0.0) moonUpInWin = true;
        }
        const winCloudPct = Math.round(cloudSum / bestSlice.length);

        let peakIdx = slotIdx[0];
        for (const idx of slotIdx) {
          if (darkAlts[idx] > darkAlts[peakIdx]) peakIdx = idx;
        }
        const peakAlt = darkAlts[peakIdx];
        const peakDt = darkTimes[peakIdx];
        const midAz = darkAzs[winMidIdx];

        const simSeps = [];
        for (const idx of slotIdx) {
          if (darkMoonAlt[idx] > 0.0) simSeps.push(darkSeps[idx]);
        }
        const minSimSep = simSeps.length > 0 ? Math.min(...simSeps) : null;

        let moonFactor;
        if (!moonUpInWin) {
          moonFactor = 25.0;
        } else {
          moonFactor = 25.0 * Math.min(1.0, winMoonSep / 120.0);
          if (winMoonSep < 30) {
            moonFactor -= 20.0 * ((30.0 - winMoonSep) / 30.0) * (moonIllumPct / 100.0);
          }
          if (isEmission) {
            moonFactor += 8.0 * (moonIllumPct / 100.0);
          }
        }

        const floorForSlot = aspect === "east" ? eastFloorDeg(midAz) : westMinAlt;
        const southPenalty = aspect === "east" && midAz > 145.0 ? -6.0 : 0.0;
        const visibilityScore =
          Math.min(35.0, Math.max(0.0, (peakAlt - floorForSlot) * 0.9)) +
          Math.min(15.0, slotHours * 6.0) +
          moonFactor +
          15.0 * (1.0 - winCloudPct / 100.0) +
          southPenalty;
        const rankScore = visibilityScore + beauty * 2.5 + fBonus;

        bucketCandidates[bucketKey].push({
          rankScore,
          minSimSep,
          catalogId: spec.catalog_id,
          data: {
            name: spec.name,
            catalog_id: spec.catalog_id,
            category: spec.category,
            size_arcmin: `${spec.size_arcmin[0]}'x${spec.size_arcmin[1]}'`,
            magnitude: spec.magnitude,
            beauty_score: Math.round(beauty),
            visibility_score: Math.round(visibilityScore),
            aspect: aspect === "east" ? "East" : "West",
            session: sessionKind === "prime" ? "Prime (<10:30 PM)" : "Late (10:30 PM+)",
            azimuth_deg: Math.round(midAz),
            compass: compassDir(midAz),
            recommended_filter: recommendedFilter(spec.category),
            starting_point: spec.starting_point,
            mosaic_recommended: mosaic.mosaic_recommended,
            mosaic_label: mosaic.mosaic_label,
            rise_above_min: formatHm(darkTimes[slotIdx[0]], tzName, eveningYmd),
            set_below_min: formatHm(new Date(darkTimes[slotIdx[slotIdx.length - 1]].getTime() + 5 * 60000), tzName, eveningYmd),
            peak_alt_deg: round1(peakAlt),
            peak_time: formatHm(peakDt, tzName, eveningYmd),
            best_window: `${formatHm(winStartDt, tzName)} – ${formatHm(winEndDt, tzName)}`,
            best_window_start_iso: formatIsoWithOffset(winStartDt, tzName),
            best_window_end_iso: formatIsoWithOffset(winEndDt, tzName),
            window_cloud_pct: winCloudPct,
            moon_separation_deg: winMoonSep,
            dark_hours_above_min: round1(slotHours),
          },
        });
      }
    }

    const targetGroups = {};
    const usedIds = new Set();
    const allSelected = [];
    for (const [bucketKey, , , quota] of bucketQuotas) {
      const cands = bucketCandidates[bucketKey].slice().sort((a, b) => b.rankScore - a.rankScore);
      const picked = [];
      for (const c of cands) {
        if (usedIds.has(c.catalogId)) continue;
        picked.push(c);
        usedIds.add(c.catalogId);
        if (picked.length >= quota) break;
      }
      targetGroups[bucketKey] = picked.map((c) => c.data);
      allSelected.push(...picked);
    }

    allSelected.sort((a, b) => b.rankScore - a.rankScore);
    const topTargets = allSelected.slice(0, 3).map((c) => c.data);
    const topSimSep = allSelected.length > 0 ? allSelected[0].minSimSep : null;
    return { topTargets, targetGroups, topSimSep };
  }

  function evaluateTransients(eveningYmd, astroStart, astroEnd, moonIllumPct, obs, tzName) {
    if (astroEnd <= astroStart) return [];
    const showers = [
      { name: "Quadrantids", start: [12, 28], end: [1, 12], peak: [1, 4], zhr: 110, note: "Low northern radiant; best pre-dawn." },
      { name: "Eta Aquariids", start: [4, 19], end: [5, 28], peak: [5, 6], zhr: 50, note: "Prime Southern Hemisphere shower; East pre-dawn." },
      { name: "Southern Delta Aquariids", start: [7, 12], end: [8, 23], peak: [7, 30], zhr: 25, note: "High overhead/East after midnight." },
      { name: "Perseids", start: [7, 17], end: [8, 24], peak: [8, 13], zhr: 100, note: "Very low on northern horizon; pre-dawn earthgrazers." },
      { name: "Orionids", start: [10, 2], end: [11, 7], peak: [10, 21], zhr: 20, note: "Fast meteors; rises in East after 11 PM." },
      { name: "Taurids", start: [10, 10], end: [11, 20], peak: [11, 5], zhr: 10, note: "Slow, bright fireballs; high in East/overhead." },
      { name: "Leonids", start: [11, 6], end: [11, 30], peak: [11, 18], zhr: 15, note: "Very fast meteors; East pre-dawn." },
      { name: "Puppid-Velids", start: [12, 1], end: [12, 15], peak: [12, 7], zhr: 10, note: "Southern sky shower; high in East late night." },
      { name: "Geminids", start: [12, 4], end: [12, 20], peak: [12, 14], zhr: 120, note: "Year's richest shower; rises NE late evening, peaks ~2 AM." },
    ];
    const [, m, d] = eveningYmd.split("-").map(Number);
    const cur = m * 100 + d;
    const out = [];
    for (const sh of showers) {
      const sVal = sh.start[0] * 100 + sh.start[1];
      const eVal = sh.end[0] * 100 + sh.end[1];
      const inWin = sVal <= eVal ? cur >= sVal && cur <= eVal : cur >= sVal || cur <= eVal;
      if (!inWin) continue;
      const evDate = new Date(`${eveningYmd}T12:00:00Z`);
      const yr = evDate.getUTCFullYear();
      let minDiff = 999;
      for (const y of [yr - 1, yr, yr + 1]) {
        const pk = new Date(Date.UTC(y, sh.peak[0] - 1, sh.peak[1], 12, 0, 0));
        const diff = Math.abs((evDate.getTime() - pk.getTime()) / 86400000);
        if (diff < minDiff) minDiff = diff;
      }
      const status = minDiff <= 1.1 ? "Peak Night" : minDiff <= 3.1 ? "Near Peak" : "Active";
      const moonNote = moonIllumPct < 25 ? "Dark moonless sky" : moonIllumPct < 60 ? "Moderate moon" : "Bright moon";
      out.push({
        kind: "Meteor Shower",
        title: `${sh.name} (${status})`,
        detail: `ZHR ~${sh.zhr} · ${moonNote}. ${sh.note}`,
        priority: minDiff <= 1.1 ? 1 : minDiff <= 3.1 ? 2 : 4,
      });
    }
    const darkSamples = sampleTimes(astroStart, astroEnd, 30);
    for (const [pName, pBody] of [["Jupiter", Astronomy.Body.Jupiter], ["Saturn", Astronomy.Body.Saturn], ["Mars", Astronomy.Body.Mars]]) {
      let bestAlt = -90;
      let bestAz = 0;
      let bestDt = null;
      let visCount = 0;
      for (const dt of darkSamples) {
        const eq = Astronomy.Equator(pBody, dt, obs, true, true);
        const hor = Astronomy.Horizon(dt, obs, eq.ra, eq.dec, "normal");
        if ((hor.azimuth < 180 && hor.altitude >= 30) || (hor.azimuth >= 180 && hor.altitude >= 45)) {
          visCount += 1;
          if (hor.altitude > bestAlt) {
            bestAlt = hor.altitude;
            bestAz = hor.azimuth;
            bestDt = dt;
          }
        }
      }
      if (visCount >= 2 && bestDt) {
        const illum = Astronomy.Illumination(pBody, bestDt);
        if (illum.mag <= 1.2) {
          out.push({
            kind: "Planet",
            title: `${pName} (mag ${illum.mag >= 0 ? "+" : ""}${illum.mag.toFixed(1)})`,
            detail: `Peaks ${Math.round(bestAlt)}° (${bestAz < 180 ? "East" : "West"}) at ${formatHm(bestDt, tzName, eveningYmd)} — optional planetary video mode.`,
            priority: 3,
          });
        }
      }
    }
    out.sort((a, b) => a.priority - b.priority);
    return out.slice(0, 4);
  }

  function applySkyGate(rawScore, effCloud, peakRainProb) {
    let cap = 100;
    const reasons = [];
    if (effCloud >= 70.0) {
      const cCap = Math.round(38.0 * Math.pow((100.0 - effCloud) / 30.0, 1.1));
      cap = Math.min(cap, cCap);
      reasons.push(`${Math.round(effCloud)}% cloud`);
    } else if (effCloud >= 55.0) {
      const cCap = Math.round(59.0 - ((effCloud - 55.0) / 15.0) * 19.0);
      cap = Math.min(cap, cCap);
      reasons.push(`${Math.round(effCloud)}% cloud`);
    }

    if (peakRainProb >= 50.0) {
      cap = Math.min(cap, 30);
      reasons.push(`${Math.round(peakRainProb)}% rain`);
    } else if (peakRainProb >= 25.0) {
      cap = Math.min(cap, 52);
      reasons.push(`${Math.round(peakRainProb)}% rain`);
    }

    const finalScore = Math.max(0, Math.min(rawScore, cap));
    const gatePenalty = rawScore - finalScore;
    const gateReason = gatePenalty > 0 ? `Capped (${reasons.join(" + ")})` : null;
    return { finalScore, gatePenalty, gateReason };
  }

  function scoreDeepSky(darkWeather, darkHours, moonIllumPct, moonDarkUpHours, topTargetSepDeg) {
    const cloudPts = Math.round(40.0 * clamp((80.0 - darkWeather.effective_cloud) / 80.0, 0.0, 1.0));

    let moonPts;
    if (moonDarkUpHours <= 0.0) {
      moonPts = 25;
    } else {
      const upFrac = clamp(moonDarkUpHours / Math.max(darkHours, 0.1), 0.0, 1.0);
      const illumFrac = clamp(moonIllumPct / 100.0, 0.0, 1.0);
      const basePenalty = 25.0 * Math.pow(illumFrac, 0.75) * Math.pow(upFrac, 0.85);
      const proxPenalty =
        topTargetSepDeg !== null
          ? 5.0 * clamp((30.0 - topTargetSepDeg) / 30.0, 0.0, 1.0)
          : 0.0;
      moonPts = Math.round(clamp(25.0 - basePenalty - proxPenalty, 0.0, 25.0));
    }

    const darknessPts = Math.round(15.0 * clamp(darkHours / 5.5, 0.0, 1.0));
    const dewPts = Math.round(10.0 * clamp((darkWeather.dew_spread_c - 1.5) / 3.5, 0.0, 1.0));
    const windPts = Math.round(10.0 * clamp((30.0 - darkWeather.wind_kmh) / 20.0, 0.0, 1.0));

    const subscores = {
      cloud: cloudPts,
      moon: moonPts,
      darkness: darknessPts,
      dew: dewPts,
      wind: windPts,
    };
    const rawScore = cloudPts + moonPts + darknessPts + dewPts + windPts;
    const { finalScore, gatePenalty, gateReason } = applySkyGate(
      rawScore,
      darkWeather.effective_cloud,
      darkWeather.peak_rain_prob
    );
    return {
      score: finalScore,
      raw_score: rawScore,
      gate_penalty: gatePenalty,
      gate_reason: gateReason,
      subscores,
    };
  }

  function scoreLunar(lunarWeather, illumPct, diamArcmin, evePeakAlt, eveHoursAbove, minAltitudeDeg) {
    let basePhase;
    if (illumPct < 10.0) {
      basePhase = 5.0 * (illumPct / 10.0);
    } else if (illumPct < 40.0) {
      basePhase = 5.0 + 21.0 * ((illumPct - 10.0) / 30.0);
    } else if (illumPct < 75.0) {
      basePhase = 26.0 + 12.0 * ((illumPct - 40.0) / 35.0);
    } else if (illumPct <= 92.0) {
      basePhase = 38.0;
    } else {
      basePhase = 38.0 - 5.0 * ((illumPct - 92.0) / 8.0);
    }

    const perigeeBonus =
      diamArcmin > 32.5
        ? 2.0 * clamp((diamArcmin - 32.5) / 1.3, 0.0, 1.0) * clamp(illumPct / 10.0, 0.0, 1.0)
        : 0.0;
    const phaseReliefPts = Math.round(clamp(basePhase + perigeeBonus, 0.0, 40.0));

    let altDurPts;
    if (evePeakAlt <= 0.0) {
      altDurPts = 0;
    } else if (evePeakAlt < minAltitudeDeg) {
      altDurPts = Math.round(5.0 * (evePeakAlt / minAltitudeDeg));
    } else {
      const durPts = 18.0 * clamp(eveHoursAbove / 4.0, 0.0, 1.0);
      const altSpan = Math.max(10.0, 70.0 - minAltitudeDeg);
      const altPts = 4.0 + 8.0 * clamp((evePeakAlt - minAltitudeDeg) / altSpan, 0.0, 1.0);
      altDurPts = Math.round(clamp(durPts + altPts, 0.0, 30.0));
    }

    const cloudPts = Math.round(
      20.0 * clamp((80.0 - lunarWeather.lunar_effective_cloud) / 80.0, 0.0, 1.0)
    );
    const windHalf = 5.0 * clamp((30.0 - lunarWeather.wind_kmh) / 20.0, 0.0, 1.0);
    const dewHalf = 5.0 * clamp((lunarWeather.dew_spread_c - 1.5) / 3.5, 0.0, 1.0);
    const steadinessPts = Math.round(clamp(windHalf + dewHalf, 0.0, 10.0));

    const subscores = {
      phase_relief: phaseReliefPts,
      altitude_duration: altDurPts,
      cloud: cloudPts,
      steadiness: steadinessPts,
    };
    const rawScore = phaseReliefPts + altDurPts + cloudPts + steadinessPts;
    const { finalScore, gatePenalty, gateReason } = applySkyGate(
      rawScore,
      lunarWeather.lunar_effective_cloud,
      lunarWeather.peak_rain_prob
    );
    return {
      score: finalScore,
      raw_score: rawScore,
      gate_penalty: gatePenalty,
      gate_reason: gateReason,
      subscores,
    };
  }

  function buildHourlyStrip(weatherRecords, nautStart, nautEnd, astroStart, astroEnd, tzName) {
    const winStartMs = nautStart.getTime() - 30 * 60000;
    const winEndMs = nautEnd.getTime() + 30 * 60000;
    const astroStartMs = astroStart.getTime();
    const astroEndMs = astroEnd.getTime();
    const out = [];
    for (const rec of weatherRecords) {
      if (rec.dtMs >= winStartMs && rec.dtMs <= winEndMs) {
        const p = getZonedParts(new Date(rec.dtMs), tzName);
        const hh = String(p.hour).padStart(2, "0");
        const mm = String(p.minute).padStart(2, "0");
        out.push({
          hour: hh,
          time: `${hh}:${mm}`,
          eff_cloud_pct: Math.round(rec.eff_cloud),
          low_pct: Math.round(rec.low),
          mid_pct: Math.round(rec.mid),
          high_pct: Math.round(rec.high),
          rain_prob_pct: Math.round(rec.rain_prob),
          is_dark: rec.dtMs >= astroStartMs && rec.dtMs <= astroEndMs,
        });
      }
    }
    return out;
  }

  function buildForecastFromPayload({ locationName, latitude, longitude, elevationM, minAltitudeDeg, weatherPayload, targets, nowDate }) {
    const tzName = weatherPayload.timezone || "UTC";
    const tzAbbrev = weatherPayload.timezone_abbreviation || "";
    const utcOffsetSec = Number(weatherPayload.utc_offset_seconds ?? 0);
    const resolvedElev = Math.round(
      Number.isFinite(Number(elevationM))
        ? Number(elevationM)
        : Number(weatherPayload.elevation ?? 0)
    );
    const minAlt = Number.isFinite(Number(minAltitudeDeg)) ? Number(minAltitudeDeg) : 15;
    const now = nowDate || new Date();
    const todayYmd = getLocalDateStr(now, tzName);

    const obs = new Astronomy.Observer(latitude, longitude, resolvedElev);
    const weatherRecords = parseWeatherRecords(weatherPayload, tzName);
    const nights = [];

    for (let dayOffset = 0; dayOffset < 7; dayOffset += 1) {
      const dayInfo = addDaysYmd(todayYmd, dayOffset);
      const eveningYmd = dayInfo.str;
      const dateLabels = formatDisplayDateInfo(eveningYmd);

      const sunWin = computeSunWindows(eveningYmd, obs, tzName);
      const moonInfo = computeMoonDetails(eveningYmd, sunWin, obs, tzName, minAlt);

      const darkWeather = summarizeWeather(weatherRecords, sunWin.astroStart, sunWin.astroEnd);
      const lunarWeather = summarizeWeather(
        weatherRecords,
        moonInfo.lunarWinStart,
        moonInfo.lunarWinEnd
      );

      const { topTargets, targetGroups, topSimSep } = evaluateTargets(
        eveningYmd,
        sunWin.noonUtc,
        sunWin.astroStart,
        sunWin.astroEnd,
        moonInfo.illumPct,
        obs,
        tzName,
        minAlt,
        targets,
        weatherRecords
      );
      const transients =
        dayOffset === 0
          ? evaluateTransients(
              eveningYmd,
              sunWin.astroStart,
              sunWin.astroEnd,
              moonInfo.illumPct,
              obs,
              tzName
            )
          : [];

      const deepSky = scoreDeepSky(
        darkWeather,
        sunWin.darkHours,
        moonInfo.illumPct,
        moonInfo.darkUpHours,
        topSimSep
      );
      const lunar = scoreLunar(
        lunarWeather,
        moonInfo.illumPct,
        moonInfo.diamArcmin,
        moonInfo.eveningPeakAlt,
        moonInfo.eveningHoursAbove,
        minAlt
      );

      const pivotToMoon = deepSky.score < 60 && lunar.score >= 70;
      const includeLunarTarget = lunar.score >= 50 || pivotToMoon;

      const defoggerAlert = darkWeather.dew_spread_c < 3.0;
      let dewRisk = "Low";
      if (darkWeather.dew_spread_c < 3.0) {
        dewRisk = "High";
      } else if (darkWeather.dew_spread_c < 5.0) {
        dewRisk = "Moderate";
      }

      const modelDisagreement = darkWeather.model_spread_pct >= 40;
      const sortedModels = Object.entries(darkWeather.per_model_cloud).sort((a, b) => a[1] - b[1]);
      const modelBreakdownText = sortedModels.map(([lbl, val]) => `${lbl} ${val}%`).join(" · ");
      const modelDisagreementMessage = modelDisagreement
        ? `Model Disagreement (±${darkWeather.model_spread_pct}%)`
        : null;

      const rainAlert = darkWeather.peak_rain_prob >= 25.0;
      const rainMessage = rainAlert ? `Rain Risk (${Math.round(darkWeather.peak_rain_prob)}%)` : null;

      const hourlySky = buildHourlyStrip(
        weatherRecords,
        sunWin.nautStart,
        sunWin.nautEnd,
        sunWin.astroStart,
        sunWin.astroEnd,
        tzName
      );

      let lunarTarget = null;
      if (dayOffset === 0 && includeLunarTarget) {
        lunarTarget = {
          name: `The Moon (${moonInfo.phaseName})`,
          moonrise: formatHm(moonInfo.moonrise, tzName, eveningYmd),
          moonset: formatHm(moonInfo.moonset, tzName, eveningYmd),
          peak_alt_deg: moonInfo.lunarPeakAlt,
          peak_time: formatHm(moonInfo.lunarPeakTime, tzName, eveningYmd),
          best_window: `${formatHm(moonInfo.lunarWinStart, tzName)} – ${formatHm(moonInfo.lunarWinEnd, tzName)}`,
          terminator_highlights: moonInfo.terminatorFeatures,
          starting_point:
            "Starting point: Video / Lucky Imaging mode (4K 30fps, 1000–2000 frames) · Shutter 1/500s–1/1000s · Gain 0–10 · Astro (VIS)",
        };
      }

      nights.push({
        date: eveningYmd,
        day_of_week: dateLabels.day_of_week,
        short_label: dayOffset === 0 ? "Tonight" : dateLabels.short_date,
        display_date: dateLabels.display_date,
        is_tonight: dayOffset === 0,
        deep_sky: deepSky,
        lunar,
        pivot_to_moon: pivotToMoon,
        defogger_alert: defoggerAlert,
        defogger_message: defoggerAlert ? "Enable DWARF 3 Lens Defogger" : null,
        rain_alert: rainAlert,
        rain_message: rainMessage,
        model_disagreement: modelDisagreement,
        model_disagreement_message: modelDisagreementMessage,
        model_spread_pct: darkWeather.model_spread_pct,
        model_breakdown_text: modelBreakdownText,
        per_model_cloud: darkWeather.per_model_cloud,
        hourly_sky: hourlySky,
        twilight: {
          sunset: formatHm(sunWin.sunset, tzName, eveningYmd),
          sunrise: formatHm(sunWin.sunrise, tzName, eveningYmd),
          nautical_start: formatHm(sunWin.nautStart, tzName, eveningYmd),
          nautical_end: formatHm(sunWin.nautEnd, tzName, eveningYmd),
          astro_start: sunWin.hasAstroDark
            ? formatHm(sunWin.astroStart, tzName, eveningYmd)
            : "No -18° dark",
          astro_end: sunWin.hasAstroDark
            ? formatHm(sunWin.astroEnd, tzName, eveningYmd)
            : "Naut window",
          astro_start_iso: formatIsoWithOffset(sunWin.astroStart, tzName),
          astro_end_iso: formatIsoWithOffset(sunWin.astroEnd, tzName),
          dark_hours: round1(sunWin.darkHours),
        },
        moon: {
          moonrise: formatHm(moonInfo.moonrise, tzName, eveningYmd),
          moonset: formatHm(moonInfo.moonset, tzName, eveningYmd),
          moonrise_iso: formatIsoWithOffset(moonInfo.moonrise, tzName),
          moonset_iso: formatIsoWithOffset(moonInfo.moonset, tzName),
          illumination_pct: moonInfo.illumPct,
          apparent_diameter_arcmin: moonInfo.diamArcmin,
          phase_name: moonInfo.phaseName,
          age_days: moonInfo.ageDays,
          dark_up_hours: round1(moonInfo.darkUpHours),
          evening_peak_alt_deg: round1(moonInfo.eveningPeakAlt),
        },
        weather_dark: {
          effective_cloud_pct: Math.round(darkWeather.effective_cloud),
          total_cloud_pct: Math.round(darkWeather.total_cloud),
          cloud_low_pct: Math.round(darkWeather.cloud_low),
          cloud_mid_pct: Math.round(darkWeather.cloud_mid),
          cloud_high_pct: Math.round(darkWeather.cloud_high),
          temp_c: round1(darkWeather.temp_c),
          dew_point_c: round1(darkWeather.dew_point_c),
          dew_spread_c: round1(darkWeather.dew_spread_c),
          dew_risk: dewRisk,
          humidity_pct: Math.round(darkWeather.humidity_pct),
          wind_kmh: round1(darkWeather.wind_kmh),
          peak_rain_prob_pct: Math.round(darkWeather.peak_rain_prob),
          mean_rain_prob_pct: Math.round(darkWeather.mean_rain_prob),
        },
        weather_lunar: {
          effective_cloud_pct: Math.round(lunarWeather.lunar_effective_cloud),
          dew_spread_c: round1(lunarWeather.dew_spread_c),
          wind_kmh: round1(lunarWeather.wind_kmh),
          peak_rain_prob_pct: Math.round(lunarWeather.peak_rain_prob),
        },
        targets: dayOffset === 0 ? topTargets : [],
        target_groups: dayOffset === 0 ? targetGroups : null,
        transients,
        lunar_target: lunarTarget,
      });
    }

    return {
      location: {
        name: locationName || `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
        latitude: Number(latitude.toFixed(4)),
        longitude: Number(longitude.toFixed(4)),
        elevation_m: resolvedElev,
        timezone: tzName,
        timezone_label: formatTimezoneLabel(tzName, utcOffsetSec),
      },
      hardware: {
        telescope: "DWARFLAB DWARF 3",
        aperture_mm: 35,
        focal_length_mm: 150,
        focal_ratio: "f/4.3",
        sensor: "Sony IMX678",
        fov_deg: "2.93° × 1.65°",
        fov_arcmin: `${DWARF3_FOV_MAJOR_ARCMIN}' × ${DWARF3_FOV_MINOR_ARCMIN}'`,
        mosaic_threshold_pct: Math.round(MOSAIC_FILL_THRESHOLD * 100),
      },
      min_altitude_deg: minAlt,
      generated_at_iso: formatIsoWithOffset(now, tzName),
      generated_at_display: formatGeneratedDisplay(now, tzName, tzAbbrev),
      is_away: true,
      nights,
    };
  }

  async function loadTargetsCatalog() {
    if (targetsCache) {
      return targetsCache;
    }
    const resp = await fetch("./targets.json", { cache: "no-cache" });
    if (!resp.ok) {
      throw new Error(`Failed to load targets.json (HTTP ${resp.status})`);
    }
    targetsCache = await resp.json();
    return targetsCache;
  }

  async function fetchWeatherPayload(latitude, longitude) {
    const cacheKey = `${Number(latitude).toFixed(4)},${Number(longitude).toFixed(4)}`;
    if (weatherCache.has(cacheKey)) {
      return weatherCache.get(cacheKey);
    }
    const params = new URLSearchParams({
      latitude: String(Number(latitude).toFixed(4)),
      longitude: String(Number(longitude).toFixed(4)),
      hourly: [
        "cloud_cover",
        "cloud_cover_low",
        "cloud_cover_mid",
        "cloud_cover_high",
        "temperature_2m",
        "dew_point_2m",
        "relative_humidity_2m",
        "wind_speed_10m",
        "precipitation_probability",
      ].join(","),
      models: ENSEMBLE_MODELS.map(([k]) => k).join(","),
      timezone: "auto",
      forecast_days: "8",
      wind_speed_unit: "kmh",
    });
    const resp = await fetch(`${OPEN_METEO_FORECAST_URL}?${params.toString()}`);
    if (!resp.ok) {
      throw new Error(`Open-Meteo weather request failed (HTTP ${resp.status})`);
    }
    const payload = await resp.json();
    if (!payload || !payload.hourly || !Array.isArray(payload.hourly.time)) {
      throw new Error("Open-Meteo returned an incomplete forecast payload.");
    }
    weatherCache.set(cacheKey, payload);
    return payload;
  }

  async function searchLocations(query) {
    const q = String(query || "").trim();
    if (q.length < 2) {
      return [];
    }
    const params = new URLSearchParams({
      name: q,
      count: "6",
      language: "en",
      format: "json",
    });
    const resp = await fetch(`${OPEN_METEO_GEOCODE_URL}?${params.toString()}`);
    if (!resp.ok) {
      throw new Error(`Open-Meteo location search failed (HTTP ${resp.status})`);
    }
    const payload = await resp.json();
    const results = Array.isArray(payload.results) ? payload.results : [];
    const mapped = results.map((r) => {
      const regionParts = [r.admin1, r.country_code || r.country].filter(Boolean);
      const displayName = regionParts.length > 0 ? `${r.name}, ${regionParts.join(", ")}` : r.name;
      return {
        name: r.name,
        display_name: displayName,
        latitude: Number(Number(r.latitude).toFixed(4)),
        longitude: Number(Number(r.longitude).toFixed(4)),
        elevation_m: Number.isFinite(Number(r.elevation)) ? Math.round(Number(r.elevation)) : 0,
        timezone: r.timezone || "auto",
        country_code: r.country_code || "",
        admin1: r.admin1 || "",
      };
    });
    // Prefer Australian hits while keeping relative order within AU / non-AU
    const au = mapped.filter((m) => m.country_code === "AU");
    const nonAu = mapped.filter((m) => m.country_code !== "AU");
    return au.concat(nonAu);
  }

  async function buildAwayForecast(config) {
    const [targets, weatherPayload] = await Promise.all([
      loadTargetsCatalog(),
      fetchWeatherPayload(config.latitude, config.longitude),
    ]);
    return buildForecastFromPayload({
      locationName: config.name,
      latitude: Number(config.latitude),
      longitude: Number(config.longitude),
      elevationM: config.elevation_m,
      minAltitudeDeg: config.min_altitude_deg ?? 15,
      weatherPayload,
      targets,
      nowDate: new Date(),
    });
  }

  return {
    SEQ_PRESETS,
    parseLatLon,
    searchLocations,
    buildAwayForecast,
    buildForecastFromPayload,
    formatTimezoneLabel,
  };
});
