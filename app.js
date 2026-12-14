(() => {
  "use strict";

  const ERROR_BANNER = document.getElementById("error-banner");
  const ERROR_DETAIL = document.getElementById("error-detail");
  const NIGHTS_GRID = document.getElementById("nights-grid");
  const WEEK_STRIP = document.getElementById("week-strip");
  const LAST_UPDATED = document.getElementById("last-updated");
  const LOCATION_META = document.getElementById("location-meta");
  const FOV_META = document.getElementById("fov-meta");
  const FOOTER_NOTE = document.getElementById("footer-note");
  const MODE_PILL_AWAY = document.getElementById("mode-pill-away");
  const NV_TOGGLE = document.getElementById("night-vision-toggle");

  const AWAY_TOGGLE = document.getElementById("away-toggle");
  const AWAY_PANEL = document.getElementById("away-panel");
  const AWAY_QUERY = document.getElementById("away-query");
  const AWAY_SEARCH_BTN = document.getElementById("away-search-btn");
  const AWAY_GPS_BTN = document.getElementById("away-gps-btn");
  const AWAY_RESULTS = document.getElementById("away-results");
  const AWAY_PRESETS = document.getElementById("away-presets");
  const AWAY_MIN_ALT = document.getElementById("away-min-alt");
  const AWAY_RESET_BTN = document.getElementById("away-reset-btn");
  const AWAY_STATUS = document.getElementById("away-status");

  const AWAY_STORAGE_KEY = "dwarf3_away_config";
  let homeData = null;
  let activeAwayConfig = null;

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getScoreBand(score) {
    const val = Number(score);
    if (val >= 80) {
      return { className: "band-excellent", label: "Excellent" };
    }
    if (val >= 60) {
      return { className: "band-good", label: "Good" };
    }
    if (val >= 40) {
      return { className: "band-marginal", label: "Marginal" };
    }
    return { className: "band-skip", label: "Skip" };
  }

  function renderSubscoreRows(items, bandClass, gatePenalty = 0, gateReason = null) {
    const rows = items
      .map(({ label, value, max }) => {
        const pct = Math.max(0, Math.min(100, Math.round((value / max) * 100)));
        return `
          <div class="subscore-row">
            <span class="subscore-label">${escapeHtml(label)}</span>
            <span class="subscore-val">${escapeHtml(value)}/${escapeHtml(max)}</span>
            <span class="subscore-bar ${bandClass}">
              <span class="subscore-fill" style="width: ${pct}%"></span>
            </span>
          </div>
        `;
      })
      .join("");
    const gateRow =
      gatePenalty > 0
        ? `
          <div class="subscore-gate-row">
            <span class="subscore-gate-label">${escapeHtml(gateReason || "Sky/Rain Cap")}</span>
            <span class="subscore-gate-val">-${escapeHtml(gatePenalty)}</span>
          </div>
        `
        : "";
    return rows + gateRow;
  }

  function getHourCloudClass(effCloud) {
    const c = Number(effCloud);
    if (c < 25) return "hour-clear";
    if (c < 50) return "hour-good";
    if (c < 70) return "hour-marginal";
    return "hour-skip";
  }

  function renderHourlyStrip(hourlySky) {
    if (!Array.isArray(hourlySky) || hourlySky.length === 0) {
      return "";
    }
    const cells = hourlySky
      .map((h) => {
        const cloudCls = getHourCloudClass(h.eff_cloud_pct);
        const darkCls = h.is_dark ? "is-dark" : "";
        const rainHtml =
          h.rain_prob_pct >= 20
            ? `<span class="hour-rain">${escapeHtml(h.rain_prob_pct)}%r</span>`
            : "";
        const tip = `${h.time} · ${h.eff_cloud_pct}% obs (L ${h.low_pct}% / M ${h.mid_pct}% / H ${h.high_pct}%) · Rain ${h.rain_prob_pct}%`;
        return `
          <div class="hour-cell ${cloudCls} ${darkCls}" title="${escapeHtml(tip)}">
            <span class="hour-time">${escapeHtml(h.hour)}</span>
            <span class="hour-cloud">${escapeHtml(h.eff_cloud_pct)}%</span>
            ${rainHtml}
          </div>
        `;
      })
      .join("");

    return `
      <div class="hourly-strip-wrap">
        <div class="hourly-strip-header">
          <span class="metric-label">Hourly Sky Obstruction (4-Model Blend)</span>
          <span class="hourly-legend-hint">Outlined = true dark</span>
        </div>
        <div class="hourly-strip">${cells}</div>
      </div>
    `;
  }

  function renderDeepSkyTarget(target, minAlt) {
    const isEmission = String(target.category || "").startsWith("Emission");
    const typeClass = isEmission ? "pill-emission" : "pill-broadband";
    const mosaicBadge = target.mosaic_recommended
      ? `<span class="pill pill-mosaic">${escapeHtml(target.mosaic_label || "Mosaic recommended")}</span>`
      : "";
    const beautyPill = target.beauty_score
      ? `<span class="pill pill-beauty" title="DWARF 3 Beauty &amp; Framing">★ ${escapeHtml(target.beauty_score)}/10</span>`
      : "";
    const dirLabel = target.compass ? `${target.compass} (${target.azimuth_deg}°)` : "";
    const windowLabel = target.aspect ? `${target.aspect} Window` : `Rise/Set ≥${minAlt}°`;

    return `
      <article class="target-item">
        <div class="target-top">
          <h4 class="target-title">
            ${escapeHtml(target.name)}
            <span class="target-id">${escapeHtml(target.catalog_id)}</span>
          </h4>
          <div class="target-pills">
            ${beautyPill}
            <span class="pill ${typeClass}">${escapeHtml(target.category)}</span>
            <span class="pill pill-filter">Filter: ${escapeHtml(target.recommended_filter)}</span>
            ${mosaicBadge}
          </div>
        </div>
        <div class="target-specs">
          <div class="target-spec-line">${escapeHtml(windowLabel)}: <strong>${escapeHtml(target.rise_above_min)} – ${escapeHtml(target.set_below_min)}</strong></div>
          <div class="target-spec-line">Peak Alt: <strong>${escapeHtml(target.peak_alt_deg)}°</strong> (${escapeHtml(target.peak_time)}${dirLabel ? ` · ${escapeHtml(dirLabel)}` : ""})</div>
          <div class="target-spec-line">Best Window: <strong>${escapeHtml(target.best_window)}${target.window_cloud_pct !== undefined && target.window_cloud_pct !== null ? ` (${escapeHtml(target.window_cloud_pct)}% cld)` : ""}</strong></div>
          <div class="target-spec-line">Moon Sep: <strong>${escapeHtml(target.moon_separation_deg)}°</strong> · Size ${escapeHtml(target.size_arcmin)}</div>
        </div>
        <div class="starting-point">${escapeHtml(target.starting_point)}</div>
      </article>
    `;
  }

  function renderTargetGroups(night, minAlt) {
    const groups = night.target_groups;
    if (!groups) {
      const legacy =
        night.targets && night.targets.length > 0
          ? night.targets.map((t) => renderDeepSkyTarget(t, minAlt)).join("")
          : `<p class="metric-sub">No catalog targets cleared ≥${escapeHtml(minAlt)}° for at least 1 hour during darkness.</p>`;
      return `
        <section aria-label="Top Deep-Sky Targets">
          <h3 class="section-heading">Top Deep-Sky Targets (≥${escapeHtml(minAlt)}° Floor)</h3>
          <div class="targets-list">${legacy}</div>
        </section>
      `;
    }

    const bucketDefs = [
      { key: "east_prime", title: "East Facing · Prime (<10:30 PM)", hint: `≥${minAlt}° (clear N, S obstructed)` },
      { key: "west_prime", title: "West Facing · Prime (<10:30 PM)", hint: `≥${Math.max(45, minAlt)}° overhead` },
      { key: "east_late", title: "East Facing · Late Night (10:30 PM+)", hint: `≥${minAlt}° (clear N, S obstructed)` },
      { key: "west_late", title: "West Facing · Late Night (10:30 PM+)", hint: `≥${Math.max(45, minAlt)}° overhead` },
    ];

    const blocks = bucketDefs
      .map(({ key, title, hint }) => {
        const items = groups[key] || [];
        const body =
          items.length > 0
            ? items.map((t) => renderDeepSkyTarget(t, minAlt)).join("")
            : `<p class="metric-sub target-empty">No catalog targets clear this aspect during astro darkness (${escapeHtml(night.twilight.astro_start)} – ${escapeHtml(night.twilight.astro_end)}).</p>`;
        return `
          <div class="target-group">
            <div class="target-group-header">
              <span class="target-group-title">${escapeHtml(title)}</span>
              <span class="target-group-hint">${escapeHtml(hint)}</span>
            </div>
            <div class="targets-list">${body}</div>
          </div>
        `;
      })
      .join("");

    return `
      <section aria-label="Recommended Deep-Sky Targets">
        <h3 class="section-heading">Deep-Sky Plan · Astro Dark ${escapeHtml(night.twilight.astro_start)} – ${escapeHtml(night.twilight.astro_end)}</h3>
        <div class="target-groups-grid">${blocks}</div>
      </section>
    `;
  }

  function renderTransients(transients) {
    if (!transients || transients.length === 0) {
      return "";
    }
    const items = transients
      .map((tr) => {
        const kindClass =
          tr.kind === "Comet"
            ? "pill-comet"
            : tr.kind === "Meteor Shower"
            ? "pill-meteor"
            : "pill-filter";
        return `
          <div class="transient-item">
            <div class="transient-top">
              <span class="pill ${kindClass}">${escapeHtml(tr.kind)}</span>
              <strong class="transient-title">${escapeHtml(tr.title)}</strong>
            </div>
            <p class="transient-detail">${escapeHtml(tr.detail)}</p>
          </div>
        `;
      })
      .join("");
    return `
      <section aria-label="Transient Opportunities" class="transients-section">
        <h3 class="section-heading">Meteor Showers, Comets &amp; Transients</h3>
        <div class="transients-list">${items}</div>
      </section>
    `;
  }

  function renderLunarTarget(lunarTarget, moon) {
    if (!lunarTarget) {
      return "";
    }
    const features = (lunarTarget.terminator_highlights || [])
      .map((f) => `<li>${escapeHtml(f)}</li>`)
      .join("");

    return `
      <section aria-label="Lunar Imaging Target">
        <h3 class="section-heading">Lunar Imaging Target</h3>
        <article class="lunar-target-card">
          <div class="target-top">
            <h4 class="target-title">${escapeHtml(lunarTarget.name)}</h4>
            <div class="target-pills">
              <span class="pill pill-mosaic">${escapeHtml(moon.illumination_pct)}% illum · ${escapeHtml(moon.apparent_diameter_arcmin)}'</span>
              <span class="pill pill-filter">Age ${escapeHtml(moon.age_days)}d</span>
            </div>
          </div>
          <div class="target-specs">
            <div class="target-spec-line">Rise/Set: <strong>${escapeHtml(lunarTarget.moonrise)} – ${escapeHtml(lunarTarget.moonset)}</strong></div>
            <div class="target-spec-line">Peak Alt: <strong>${escapeHtml(lunarTarget.peak_alt_deg)}°</strong> (${escapeHtml(lunarTarget.peak_time)})</div>
            <div class="target-spec-line">Best Window: <strong>${escapeHtml(lunarTarget.best_window)}</strong></div>
            <div class="target-spec-line">Phase: <strong>${escapeHtml(moon.phase_name)}</strong></div>
          </div>
          <div class="target-spec-line">
            <strong>Terminator highlights:</strong>
            <ul class="terminator-list">${features}</ul>
          </div>
          <div class="starting-point">${escapeHtml(lunarTarget.starting_point)}</div>
        </article>
      </section>
    `;
  }

  function renderNightCard(night, minAlt) {
    const dsBand = getScoreBand(night.deep_sky.score);
    const lnBand = getScoreBand(night.lunar.score);

    const dsRows = renderSubscoreRows(
      [
        { label: "Cloud Cover", value: night.deep_sky.subscores.cloud, max: 40 },
        { label: "Moon Interference", value: night.deep_sky.subscores.moon, max: 25 },
        { label: "Darkness Window", value: night.deep_sky.subscores.darkness, max: 15 },
        { label: "Dew Spread", value: night.deep_sky.subscores.dew, max: 10 },
        { label: "Wind", value: night.deep_sky.subscores.wind, max: 10 },
      ],
      dsBand.className,
      night.deep_sky.gate_penalty || 0,
      night.deep_sky.gate_reason
    );

    const lnRows = renderSubscoreRows(
      [
        { label: "Phase & Relief", value: night.lunar.subscores.phase_relief, max: 40 },
        { label: "Alt & Evening", value: night.lunar.subscores.altitude_duration, max: 30 },
        { label: "Cloud Cover", value: night.lunar.subscores.cloud, max: 20 },
        { label: "Steadiness", value: night.lunar.subscores.steadiness, max: 10 },
      ],
      lnBand.className,
      night.lunar.gate_penalty || 0,
      night.lunar.gate_reason
    );

    const tonightBadge = night.is_tonight
      ? `<span class="badge badge-tonight">Tonight</span>`
      : "";
    const pivotBadge = night.pivot_to_moon
      ? `<span class="badge badge-pivot">Pivot to Moon</span>`
      : "";
    const defoggerBadge = night.defogger_alert
      ? `<span class="badge badge-defogger">${escapeHtml(night.defogger_message || "Enable DWARF 3 Lens Defogger")}</span>`
      : "";
    const rainBadge = night.rain_alert
      ? `<span class="badge badge-rain">${escapeHtml(night.rain_message || "Rain Risk")}</span>`
      : "";
    const disagreementBadge = night.model_disagreement
      ? `<span class="badge badge-disagreement" title="${escapeHtml(night.model_breakdown_text || "")}">${escapeHtml(night.model_disagreement_message || "Model Disagreement")}</span>`
      : "";

    const hourlyStripHtml = renderHourlyStrip(night.hourly_sky);
    const rainSuffix =
      night.weather_dark.peak_rain_prob_pct >= 10
        ? ` · Rain ${escapeHtml(night.weather_dark.peak_rain_prob_pct)}%`
        : "";
    const modelLineHtml = night.model_breakdown_text
      ? `<span class="metric-sub">${escapeHtml(night.model_breakdown_text)}${rainSuffix}</span>`
      : "";

    const targetGroupsHtml = night.is_tonight ? renderTargetGroups(night, minAlt) : "";
    const transientsHtml = night.is_tonight ? renderTransients(night.transients) : "";
    const lunarTargetHtml = night.is_tonight ? renderLunarTarget(night.lunar_target, night.moon) : "";

    return `
      <section class="night-card ${night.is_tonight ? "is-tonight" : ""}" id="night-${escapeHtml(night.date)}">
        <div class="card-header">
          <div class="card-title-group">
            <h2>${escapeHtml(night.display_date)}</h2>
            <p class="card-subtitle">${escapeHtml(night.day_of_week)} · ${escapeHtml(night.twilight.dark_hours)}h true darkness</p>
          </div>
          <div class="alert-badges">
            ${tonightBadge}
            ${pivotBadge}
            ${rainBadge}
            ${disagreementBadge}
            ${defoggerBadge}
          </div>
        </div>

        <div class="scores-pair">
          <div class="score-box ${dsBand.className}">
            <div class="score-box-top">
              <span class="score-kind">Deep-Sky</span>
              <span class="band-pill ${dsBand.className}">${dsBand.label}</span>
            </div>
            <div class="score-figure ${dsBand.className}">
              <span class="score-num">${escapeHtml(night.deep_sky.score)}</span>
              <span class="score-denom">/100</span>
            </div>
            <div class="subscores-list">${dsRows}</div>
          </div>

          <div class="score-box ${lnBand.className}">
            <div class="score-box-top">
              <span class="score-kind">Lunar</span>
              <span class="band-pill ${lnBand.className}">${lnBand.label}</span>
            </div>
            <div class="score-figure ${lnBand.className}">
              <span class="score-num">${escapeHtml(night.lunar.score)}</span>
              <span class="score-denom">/100</span>
            </div>
            <div class="subscores-list">${lnRows}</div>
          </div>
        </div>

        ${hourlyStripHtml}

        <div class="metrics-grid">
          <div class="metric-cell">
            <span class="metric-label">Astro Dark (-18°)</span>
            <span class="metric-value">${escapeHtml(night.twilight.astro_start)} – ${escapeHtml(night.twilight.astro_end)}</span>
            <span class="metric-sub">Naut (-12°): ${escapeHtml(night.twilight.nautical_start)} – ${escapeHtml(night.twilight.nautical_end)}</span>
          </div>

          <div class="metric-cell">
            <span class="metric-label">Moon Phase &amp; Size</span>
            <span class="metric-value">${escapeHtml(night.moon.phase_name)} (${escapeHtml(night.moon.illumination_pct)}%)</span>
            <span class="metric-sub">Age ${escapeHtml(night.moon.age_days)}d · ${escapeHtml(night.moon.apparent_diameter_arcmin)}' diam</span>
          </div>

          <div class="metric-cell">
            <span class="metric-label">Moonrise / Moonset</span>
            <span class="metric-value">${escapeHtml(night.moon.moonrise)} / ${escapeHtml(night.moon.moonset)}</span>
            <span class="metric-sub">Up in dark: ${escapeHtml(night.moon.dark_up_hours)}h · Eve peak ${escapeHtml(night.moon.evening_peak_alt_deg)}°</span>
          </div>

          <div class="metric-cell">
            <span class="metric-label">Sky Obstruction</span>
            <span class="metric-value">${escapeHtml(night.weather_dark.effective_cloud_pct)}%</span>
            <span class="metric-sub">L ${escapeHtml(night.weather_dark.cloud_low_pct)}% · M ${escapeHtml(night.weather_dark.cloud_mid_pct)}% · H ${escapeHtml(night.weather_dark.cloud_high_pct)}%</span>
            ${modelLineHtml}
          </div>

          <div class="metric-cell">
            <span class="metric-label">Dew Spread (${escapeHtml(night.weather_dark.dew_risk)})</span>
            <span class="metric-value">${escapeHtml(night.weather_dark.dew_spread_c)}°C</span>
            <span class="metric-sub">${escapeHtml(night.weather_dark.temp_c)}°C temp / ${escapeHtml(night.weather_dark.dew_point_c)}°C dew (${escapeHtml(night.weather_dark.humidity_pct)}% RH)</span>
          </div>

          <div class="metric-cell">
            <span class="metric-label">Wind (Dark Hours)</span>
            <span class="metric-value">${escapeHtml(night.weather_dark.wind_kmh)} km/h</span>
            <span class="metric-sub">Sunset ${escapeHtml(night.twilight.sunset)} · Sunrise ${escapeHtml(night.twilight.sunrise)}</span>
          </div>
        </div>

        ${targetGroupsHtml}

        ${transientsHtml}

        ${lunarTargetHtml}
      </section>
    `;
  }

  function renderWeekStrip(nights) {
    WEEK_STRIP.innerHTML = nights
      .map((n) => {
        const dsBand = getScoreBand(n.deep_sky.score);
        const lnBand = getScoreBand(n.lunar.score);
        const tag = n.pivot_to_moon ? "Moon" : n.defogger_alert ? "Dew" : `${n.weather_dark.effective_cloud_pct}% cld`;
        return `
          <a class="strip-chip" href="#night-${escapeHtml(n.date)}">
            <span class="strip-day">${escapeHtml(n.short_label)}</span>
            <div class="strip-scores">
              <span class="${dsBand.className}" title="Deep-Sky Score">DS ${escapeHtml(n.deep_sky.score)}</span>
              <span class="${lnBand.className}" title="Lunar Score">LN ${escapeHtml(n.lunar.score)}</span>
            </div>
            <span class="strip-tag">${escapeHtml(tag)}</span>
          </a>
        `;
      })
      .join("");
  }

  function renderForecastData(data) {
    ERROR_BANNER.classList.add("hidden");
    const minAlt = Number(data.min_altitude_deg ?? 30);
    if (data.location) {
      LOCATION_META.textContent = `${data.location.name} (${data.location.latitude}°, ${data.location.longitude}° · ${data.location.elevation_m}m) · ≥${minAlt}° Horizon Floor · ${data.location.timezone_label}`;
    }
    if (data.hardware) {
      FOV_META.textContent = `FOV ${data.hardware.fov_deg} (${data.hardware.fov_arcmin})`;
    }
    LAST_UPDATED.textContent = data.generated_at_display || data.generated_at_iso || "Unknown";

    const isAway = Boolean(data.is_away);
    MODE_PILL_AWAY.classList.toggle("hidden", !isAway);
    if (FOOTER_NOTE) {
      const tzLabel = data.location ? data.location.timezone_label : "AEST (UTC+10)";
      FOOTER_NOTE.textContent = isAway
        ? `Live 4-Model Ensemble via Open-Meteo (ECMWF·ICON·GFS·JMA) · Browser ephemeris via Astronomy Engine · All times ${tzLabel}`
        : `4-Model Ensemble via Open-Meteo (ECMWF·ICON·GFS·JMA) · Ephemeris via PyEphem · All times ${tzLabel}`;
    }

    renderWeekStrip(data.nights);
    NIGHTS_GRID.innerHTML = data.nights.map((n) => renderNightCard(n, minAlt)).join("");
  }

  function showError(message) {
    ERROR_DETAIL.textContent = message;
    ERROR_BANNER.classList.remove("hidden");
    NIGHTS_GRID.innerHTML = "";
    WEEK_STRIP.innerHTML = "";
    LAST_UPDATED.textContent = "Unavailable";
  }

  function setAwayStatus(message, isError = false) {
    AWAY_STATUS.textContent = message || "";
    AWAY_STATUS.classList.toggle("is-error", Boolean(isError));
  }

  function setAwayBusy(busy) {
    AWAY_SEARCH_BTN.disabled = busy;
    AWAY_GPS_BTN.disabled = busy;
    AWAY_MIN_ALT.disabled = busy;
  }

  function setAwayUiOpen(open) {
    AWAY_PANEL.classList.toggle("hidden", !open);
    AWAY_TOGGLE.setAttribute("aria-pressed", open ? "true" : "false");
    AWAY_TOGGLE.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function saveAwayConfig(config) {
    activeAwayConfig = { ...config };
    try {
      window.localStorage.setItem(AWAY_STORAGE_KEY, JSON.stringify(activeAwayConfig));
    } catch (_err) {
      // Ignore storage failures in private browsing
    }
  }

  function loadSavedAwayConfig() {
    try {
      const raw = window.localStorage.getItem(AWAY_STORAGE_KEY);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw);
      if (parsed && Number.isFinite(Number(parsed.latitude)) && Number.isFinite(Number(parsed.longitude))) {
        return parsed;
      }
    } catch (_err) {
      // Ignore malformed storage
    }
    return null;
  }

  function clearAwayConfig() {
    activeAwayConfig = null;
    try {
      window.localStorage.removeItem(AWAY_STORAGE_KEY);
    } catch (_err) {
      // Ignore storage errors
    }
  }

  async function applyAwayLocation(config) {
    if (!window.Dwarf3Away) {
      setAwayStatus("Away mode engine failed to load.", true);
      return;
    }
    const minAlt = Number(config.min_altitude_deg ?? AWAY_MIN_ALT.value ?? 15);
    AWAY_MIN_ALT.value = String(minAlt);
    const normalized = {
      name: config.name || `${Number(config.latitude).toFixed(4)}, ${Number(config.longitude).toFixed(4)}`,
      latitude: Number(config.latitude),
      longitude: Number(config.longitude),
      elevation_m: config.elevation_m,
      min_altitude_deg: minAlt,
    };

    setAwayBusy(true);
    setAwayStatus(`Calculating 7-night forecast for ${normalized.name}…`);
    AWAY_RESULTS.classList.add("hidden");
    AWAY_RESULTS.innerHTML = "";

    try {
      const forecast = await window.Dwarf3Away.buildAwayForecast(normalized);
      saveAwayConfig(normalized);
      renderForecastData(forecast);
      setAwayStatus(`Live Away forecast active: ${forecast.location.name} (≥${minAlt}° floor).`);
    } catch (err) {
      setAwayStatus(
        `Could not compute Away forecast (${err && err.message ? err.message : String(err)}).`,
        true
      );
    } finally {
      setAwayBusy(false);
    }
  }

  function renderAwayPresets() {
    if (!window.Dwarf3Away || !AWAY_PRESETS) {
      return;
    }
    AWAY_PRESETS.innerHTML = window.Dwarf3Away.SEQ_PRESETS.map(
      (preset, idx) =>
        `<button type="button" class="preset-chip" data-preset-idx="${idx}">${escapeHtml(preset.short_name || preset.name)}</button>`
    ).join("");

    AWAY_PRESETS.addEventListener("click", (evt) => {
      const btn = evt.target.closest("[data-preset-idx]");
      if (!btn) {
        return;
      }
      const preset = window.Dwarf3Away.SEQ_PRESETS[Number(btn.dataset.presetIdx)];
      if (!preset) {
        return;
      }
      AWAY_QUERY.value = preset.name;
      applyAwayLocation({
        name: preset.name,
        latitude: preset.latitude,
        longitude: preset.longitude,
        elevation_m: preset.elevation_m,
        min_altitude_deg: Number(AWAY_MIN_ALT.value || preset.min_altitude_deg || 15),
      });
    });
  }

  function renderSearchResults(results) {
    if (!results || results.length === 0) {
      AWAY_RESULTS.innerHTML = `<span class="away-status">No matching places found. Try a nearby town or paste "lat, lon".</span>`;
      AWAY_RESULTS.classList.remove("hidden");
      return;
    }

    AWAY_RESULTS.innerHTML = results
      .map(
        (loc, idx) =>
          `<button type="button" class="result-chip" data-result-idx="${idx}">${escapeHtml(loc.display_name)}</button>`
      )
      .join("");
    AWAY_RESULTS.classList.remove("hidden");

    AWAY_RESULTS.onclick = (evt) => {
      const btn = evt.target.closest("[data-result-idx]");
      if (!btn) {
        return;
      }
      const loc = results[Number(btn.dataset.resultIdx)];
      if (!loc) {
        return;
      }
      AWAY_QUERY.value = loc.display_name;
      applyAwayLocation({
        name: loc.display_name,
        latitude: loc.latitude,
        longitude: loc.longitude,
        elevation_m: loc.elevation_m,
        min_altitude_deg: Number(AWAY_MIN_ALT.value || 15),
      });
    };
  }

  async function handleSearch() {
    if (!window.Dwarf3Away) {
      return;
    }
    const raw = AWAY_QUERY.value.trim();
    if (!raw) {
      setAwayStatus('Enter a town name or coordinates like "-28.04, 152.55".', true);
      return;
    }

    const parsedCoords = window.Dwarf3Away.parseLatLon(raw);
    if (parsedCoords) {
      await applyAwayLocation({
        name: `Custom (${parsedCoords.latitude}°, ${parsedCoords.longitude}°)`,
        latitude: parsedCoords.latitude,
        longitude: parsedCoords.longitude,
        elevation_m: undefined,
        min_altitude_deg: Number(AWAY_MIN_ALT.value || 15),
      });
      return;
    }

    setAwayBusy(true);
    setAwayStatus(`Searching places matching "${raw}"…`);
    try {
      const results = await window.Dwarf3Away.searchLocations(raw);
      if (results.length === 1) {
        const only = results[0];
        AWAY_QUERY.value = only.display_name;
        await applyAwayLocation({
          name: only.display_name,
          latitude: only.latitude,
          longitude: only.longitude,
          elevation_m: only.elevation_m,
          min_altitude_deg: Number(AWAY_MIN_ALT.value || 15),
        });
      } else {
        renderSearchResults(results);
        setAwayStatus(results.length > 0 ? "Select a matching location below:" : "");
      }
    } catch (err) {
      setAwayStatus(
        `Location search failed (${err && err.message ? err.message : String(err)}).`,
        true
      );
    } finally {
      setAwayBusy(false);
    }
  }

  function handleGps() {
    if (!navigator.geolocation) {
      setAwayStatus("Browser GPS geolocation is unavailable on this device.", true);
      return;
    }
    setAwayBusy(true);
    setAwayStatus("Requesting phone GPS coordinates…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(4));
        const lon = Number(pos.coords.longitude.toFixed(4));
        const elev = Number.isFinite(pos.coords.altitude)
          ? Math.round(pos.coords.altitude)
          : undefined;
        AWAY_QUERY.value = `${lat}, ${lon}`;
        applyAwayLocation({
          name: `GPS (${lat}°, ${lon}°)`,
          latitude: lat,
          longitude: lon,
          elevation_m: elev,
          min_altitude_deg: Number(AWAY_MIN_ALT.value || 15),
        });
      },
      (geoErr) => {
        setAwayBusy(false);
        setAwayStatus(`GPS unavailable: ${geoErr.message}`, true);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  async function resetToHome() {
    clearAwayConfig();
    setAwayUiOpen(false);
    setAwayStatus("");
    AWAY_RESULTS.classList.add("hidden");
    AWAY_RESULTS.innerHTML = "";
    if (homeData) {
      const siteTz = (homeData.location && homeData.location.timezone) || "Australia/Brisbane";
      const firstDate = homeData.nights && homeData.nights[0] && homeData.nights[0].date;
      if (firstDate && firstDate >= getTodayYmdInTz(siteTz)) {
        renderForecastData(homeData);
        return;
      }
    }
    await fetchHomeForecast();
  }

  function setupAwayControls() {
    renderAwayPresets();

    AWAY_TOGGLE.addEventListener("click", () => {
      const isCurrentlyOpen = !AWAY_PANEL.classList.contains("hidden");
      setAwayUiOpen(!isCurrentlyOpen);
      if (!isCurrentlyOpen && !activeAwayConfig) {
        setAwayStatus("Pick a dark-sky preset, search a town, paste lat/lon, or tap Use GPS.");
      }
    });

    AWAY_SEARCH_BTN.addEventListener("click", handleSearch);
    AWAY_QUERY.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        handleSearch();
      }
    });
    AWAY_GPS_BTN.addEventListener("click", handleGps);
    AWAY_RESET_BTN.addEventListener("click", resetToHome);

    AWAY_MIN_ALT.addEventListener("change", () => {
      if (activeAwayConfig) {
        applyAwayLocation({
          ...activeAwayConfig,
          min_altitude_deg: Number(AWAY_MIN_ALT.value || 15),
        });
      }
    });
  }

  function setupNightVisionToggle() {
    const saved = window.localStorage.getItem("dwarf3_nv_mode") === "1";
    if (saved) {
      document.body.classList.add("red-night-vision");
      NV_TOGGLE.setAttribute("aria-pressed", "true");
    }
    NV_TOGGLE.addEventListener("click", () => {
      const enabled = document.body.classList.toggle("red-night-vision");
      NV_TOGGLE.setAttribute("aria-pressed", enabled ? "true" : "false");
      window.localStorage.setItem("dwarf3_nv_mode", enabled ? "1" : "0");
    });
  }

  function getTodayYmdInTz(tzName) {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: tzName || "Australia/Brisbane",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
    } catch (_err) {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Australia/Brisbane",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
    }
  }

  async function fetchHomeForecast() {
    let resp = await fetch(`./data.json?t=${Date.now()}`, { cache: "no-store" });
    if (!resp.ok) {
      resp = await fetch("./data.json", { cache: "no-store" });
    }
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} ${resp.statusText}`);
    }
    const data = await resp.json();
    if (!data || !Array.isArray(data.nights) || data.nights.length === 0) {
      throw new Error("Forecast JSON is missing the 7-night schedule.");
    }
    homeData = data;
    renderForecastData(data);

    const siteTz = (data.location && data.location.timezone) || "Australia/Brisbane";
    const todayYmd = getTodayYmdInTz(siteTz);
    const firstNightDate = data.nights[0] && data.nights[0].date;
    if (
      firstNightDate &&
      firstNightDate < todayYmd &&
      window.Dwarf3Away &&
      data.location &&
      !activeAwayConfig &&
      !loadSavedAwayConfig()
    ) {
      try {
        const liveHome = await window.Dwarf3Away.buildAwayForecast({
          name: data.location.name,
          latitude: data.location.latitude,
          longitude: data.location.longitude,
          elevation_m: data.location.elevation_m,
          min_altitude_deg: data.min_altitude_deg ?? 30,
        });
        liveHome.is_away = false;
        homeData = liveHome;
        if (!activeAwayConfig) {
          renderForecastData(liveHome);
        }
        return liveHome;
      } catch (_err) {
        // Offline or Open-Meteo unreachable: keep cached data.json rendered above
      }
    }
    return data;
  }

  async function init() {
    setupNightVisionToggle();
    setupAwayControls();

    const savedAway = loadSavedAwayConfig();
    try {
      await fetchHomeForecast();
    } catch (err) {
      if (!savedAway) {
        showError(`Could not load ./data.json (${err && err.message ? err.message : String(err)}).`);
      }
    }

    if (savedAway) {
      setAwayUiOpen(true);
      AWAY_QUERY.value = savedAway.name || `${savedAway.latitude}, ${savedAway.longitude}`;
      await applyAwayLocation(savedAway);
    }
  }

  init();
})();
