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

  function parseWeatherRecords(payload, tzName) {
    const hourly = payload.hourly;
    const times = hourly.time;
    const records = [];
    for (let i = 0; i < times.length; i += 1) {
      const [datePart, timePart] = String(times[i]).split("T");
      const [y, m, d] = datePart.split("-").map(Number);
      const [hh, mm] = timePart.split(":").map(Number);
      const dt = zonedTimeToUtc(y, m, d, hh, mm, tzName);
      const low = Number(hourly.cloudcover_low[i] ?? 0);
      const mid = Number(hourly.cloudcover_mid[i] ?? 0);
      const high = Number(hourly.cloudcover_high[i] ?? 0);
      const temp = Number(hourly.temperature_2m[i]);
      const dew = Number(hourly.dew_point_2m[i]);
      const rh = Number(hourly.relative_humidity_2m[i] ?? 0);
      const wind = Number(hourly.wind_speed_10m[i] ?? 0);
      const effCloud = Math.min(100.0, (2.0 * low + 1.5 * mid + 1.0 * high) / 4.5);
      records.push({
        dtMs: dt.getTime(),
        eff_cloud: effCloud,
        low,
        mid,
        high,
        temp,
        dew,
        spread: temp - dew,
        rh,
        wind,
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

    const tempC = avg("temp");
    const dewC = avg("dew");
    return {
      effective_cloud: avg("eff_cloud"),
      cloud_low: avg("low"),
      cloud_mid: avg("mid"),
      cloud_high: avg("high"),
      temp_c: tempC,
      dew_point_c: dewC,
      dew_spread_c: tempC - dewC,
      humidity_pct: avg("rh"),
      wind_kmh: avg("wind"),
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
    targets
  ) {
    if (astroEnd <= astroStart) {
      return { topTargets: [], topSimSep: null };
    }

    const darkTimes = sampleTimes(astroStart, astroEnd, 5);
    const astroMid = new Date((astroStart.getTime() + astroEnd.getTime()) / 2);

    const darkMoonAlt = [];
    const darkMoonEq = [];
    for (const dt of darkTimes) {
      const mEq = Astronomy.Equator(Astronomy.Body.Moon, dt, obs, true, true);
      const mHor = Astronomy.Horizon(dt, obs, mEq.ra, mEq.dec, "normal");
      darkMoonEq.push(mEq);
      darkMoonAlt.push(mHor.altitude);
    }

    const spanStart = new Date(noonUtc.getTime() - 6 * 3600000);
    const spanEnd = new Date(spanStart.getTime() + 36 * 3600000);
    const spanTimes = sampleTimes(spanStart, spanEnd, 5);

    const candidates = [];
    for (const spec of targets) {
      Astronomy.DefineStar(
        Astronomy.Body.Star1,
        parseRaHours(spec.ra),
        parseDecDeg(spec.dec),
        1000
      );
      const starEq = Astronomy.Equator(Astronomy.Body.Star1, astroMid, obs, true, true);

      const darkAlts = [];
      const darkSeps = [];
      const aboveIdx = [];
      for (let i = 0; i < darkTimes.length; i += 1) {
        const hor = Astronomy.Horizon(darkTimes[i], obs, starEq.ra, starEq.dec, "normal");
        darkAlts.push(hor.altitude);
        darkSeps.push(Astronomy.AngleBetween(darkMoonEq[i].vec, starEq.vec));
        if (hor.altitude >= minAltitudeDeg) {
          aboveIdx.push(i);
        }
      }

      const darkAboveHours = aboveIdx.length * (5.0 / 60.0);
      if (darkAboveHours < 1.0) {
        continue;
      }

      let peakIdx = aboveIdx[0];
      for (const idx of aboveIdx) {
        if (darkAlts[idx] > darkAlts[peakIdx]) {
          peakIdx = idx;
        }
      }
      const peakAlt = darkAlts[peakIdx];
      const peakDt = darkTimes[peakIdx];

      const runs = [];
      for (const idx of aboveIdx) {
        if (runs.length === 0 || idx !== runs[runs.length - 1][runs[runs.length - 1].length - 1] + 1) {
          runs.push([idx]);
        } else {
          runs[runs.length - 1].push(idx);
        }
      }
      let longestRun = runs[0];
      for (const r of runs) {
        if (r.length > longestRun.length) {
          longestRun = r;
        }
      }

      const winLen = Math.min(longestRun.length, 36);
      let bestSlice = longestRun.slice(0, winLen);
      let bestScore = -1e9;
      for (let startPos = 0; startPos <= longestRun.length - winLen; startPos += 1) {
        const sl = longestRun.slice(startPos, startPos + winLen);
        let val = 0;
        for (const i of sl) {
          val += darkAlts[i] - (darkMoonAlt[i] > 0.0 ? 12.0 * (moonIllumPct / 100.0) : 0.0);
        }
        if (val > bestScore) {
          bestScore = val;
          bestSlice = sl;
        }
      }

      const winStartDt = darkTimes[bestSlice[0]];
      const winEndDt = new Date(darkTimes[bestSlice[bestSlice.length - 1]].getTime() + 5 * 60000);
      const winMidIdx = bestSlice[Math.floor(bestSlice.length / 2)];
      const winMoonSep = Math.round(darkSeps[winMidIdx]);
      const moonUpInWin = bestSlice.some((i) => darkMoonAlt[i] > 0.0);

      let minSimSep = null;
      for (const idx of aboveIdx) {
        if (darkMoonAlt[idx] > 0.0) {
          if (minSimSep === null || darkSeps[idx] < minSimSep) {
            minSimSep = darkSeps[idx];
          }
        }
      }

      const spanAlts = spanTimes.map(
        (dt) => Astronomy.Horizon(dt, obs, starEq.ra, starEq.dec, "normal").altitude
      );
      let centerIdx = 0;
      let bestDtDist = Infinity;
      const peakMs = peakDt.getTime();
      for (let i = 0; i < spanTimes.length; i += 1) {
        const dist = Math.abs(spanTimes[i].getTime() - peakMs);
        if (dist < bestDtDist) {
          bestDtDist = dist;
          centerIdx = i;
        }
      }

      let leftIdx = centerIdx;
      while (leftIdx > 0 && spanAlts[leftIdx - 1] >= minAltitudeDeg) {
        leftIdx -= 1;
      }
      let rightIdx = centerIdx;
      while (rightIdx < spanTimes.length - 1 && spanAlts[rightIdx + 1] >= minAltitudeDeg) {
        rightIdx += 1;
      }

      let riseDt = null;
      let setDt = null;
      if (!(leftIdx === 0 && rightIdx === spanTimes.length - 1)) {
        riseDt =
          leftIdx > 0
            ? refineCrossing(
                obs,
                starEq.ra,
                starEq.dec,
                spanTimes[leftIdx - 1],
                spanTimes[leftIdx],
                true,
                minAltitudeDeg
              )
            : spanTimes[0];
        setDt =
          rightIdx < spanTimes.length - 1
            ? refineCrossing(
                obs,
                starEq.ra,
                starEq.dec,
                spanTimes[rightIdx],
                spanTimes[rightIdx + 1],
                false,
                minAltitudeDeg
              )
            : spanTimes[spanTimes.length - 1];
      }

      const isEmission = String(spec.category).startsWith("Emission");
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

      const rankScore =
        (peakAlt - minAltitudeDeg) * 1.2 + Math.min(12.0, darkAboveHours * 4.0) + moonFactor;
      const mosaic = evaluateMosaic(spec.size_arcmin);

      candidates.push({
        rankScore,
        minSimSep,
        data: {
          name: spec.name,
          catalog_id: spec.catalog_id,
          category: spec.category,
          size_arcmin: `${spec.size_arcmin[0]}'x${spec.size_arcmin[1]}'`,
          magnitude: spec.magnitude,
          recommended_filter: recommendedFilter(spec.category),
          starting_point: spec.starting_point,
          mosaic_recommended: mosaic.mosaic_recommended,
          mosaic_label: mosaic.mosaic_label,
          rise_above_min: riseDt ? formatHm(riseDt, tzName, eveningYmd) : `Always ≥${minAltitudeDeg}°`,
          set_below_min: setDt ? formatHm(setDt, tzName, eveningYmd) : `Always ≥${minAltitudeDeg}°`,
          peak_alt_deg: round1(peakAlt),
          peak_time: formatHm(peakDt, tzName, eveningYmd),
          best_window: `${formatHm(winStartDt, tzName)} – ${formatHm(winEndDt, tzName)}`,
          best_window_start_iso: formatIsoWithOffset(winStartDt, tzName),
          best_window_end_iso: formatIsoWithOffset(winEndDt, tzName),
          moon_separation_deg: winMoonSep,
          dark_hours_above_min: round1(darkAboveHours),
        },
      });
    }

    candidates.sort((a, b) => b.rankScore - a.rankScore);
    const topTargets = candidates.slice(0, 3).map((c) => c.data);
    const topSimSep = candidates.length > 0 ? candidates[0].minSimSep : null;
    return { topTargets, topSimSep };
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
    const score = cloudPts + moonPts + darknessPts + dewPts + windPts;
    return { score, subscores };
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

    const cloudPts = Math.round(20.0 * clamp((80.0 - lunarWeather.effective_cloud) / 80.0, 0.0, 1.0));
    const windHalf = 5.0 * clamp((30.0 - lunarWeather.wind_kmh) / 20.0, 0.0, 1.0);
    const dewHalf = 5.0 * clamp((lunarWeather.dew_spread_c - 1.5) / 3.5, 0.0, 1.0);
    const steadinessPts = Math.round(clamp(windHalf + dewHalf, 0.0, 10.0));

    const subscores = {
      phase_relief: phaseReliefPts,
      altitude_duration: altDurPts,
      cloud: cloudPts,
      steadiness: steadinessPts,
    };
    const score = phaseReliefPts + altDurPts + cloudPts + steadinessPts;
    return { score, subscores };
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

      const { topTargets, topSimSep } = evaluateTargets(
        eveningYmd,
        sunWin.noonUtc,
        sunWin.astroStart,
        sunWin.astroEnd,
        moonInfo.illumPct,
        obs,
        tzName,
        minAlt,
        targets
      );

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

      let lunarTarget = null;
      if (includeLunarTarget) {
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
          cloud_low_pct: Math.round(darkWeather.cloud_low),
          cloud_mid_pct: Math.round(darkWeather.cloud_mid),
          cloud_high_pct: Math.round(darkWeather.cloud_high),
          temp_c: round1(darkWeather.temp_c),
          dew_point_c: round1(darkWeather.dew_point_c),
          dew_spread_c: round1(darkWeather.dew_spread_c),
          dew_risk: dewRisk,
          humidity_pct: Math.round(darkWeather.humidity_pct),
          wind_kmh: round1(darkWeather.wind_kmh),
        },
        weather_lunar: {
          effective_cloud_pct: Math.round(lunarWeather.effective_cloud),
          dew_spread_c: round1(lunarWeather.dew_spread_c),
          wind_kmh: round1(lunarWeather.wind_kmh),
        },
        targets: topTargets,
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
        "cloudcover_low",
        "cloudcover_mid",
        "cloudcover_high",
        "temperature_2m",
        "dew_point_2m",
        "relative_humidity_2m",
        "wind_speed_10m",
      ].join(","),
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
