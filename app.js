(() => {
  "use strict";

  const ERROR_BANNER = document.getElementById("error-banner");
  const ERROR_DETAIL = document.getElementById("error-detail");
  const NIGHTS_GRID = document.getElementById("nights-grid");
  const WEEK_STRIP = document.getElementById("week-strip");
  const LAST_UPDATED = document.getElementById("last-updated");
  const LOCATION_META = document.getElementById("location-meta");
  const FOV_META = document.getElementById("fov-meta");
  const NV_TOGGLE = document.getElementById("night-vision-toggle");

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

  function renderSubscoreRows(items, bandClass) {
    return items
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
  }

  function renderDeepSkyTarget(target) {
    const isEmission = String(target.category || "").startsWith("Emission");
    const typeClass = isEmission ? "pill-emission" : "pill-broadband";
    const mosaicBadge = target.mosaic_recommended
      ? `<span class="pill pill-mosaic">${escapeHtml(target.mosaic_label || "Mosaic recommended")}</span>`
      : "";

    return `
      <article class="target-item">
        <div class="target-top">
          <h4 class="target-title">
            ${escapeHtml(target.name)}
            <span class="target-id">${escapeHtml(target.catalog_id)}</span>
          </h4>
          <div class="target-pills">
            <span class="pill ${typeClass}">${escapeHtml(target.category)}</span>
            <span class="pill pill-filter">Filter: ${escapeHtml(target.recommended_filter)}</span>
            ${mosaicBadge}
          </div>
        </div>
        <div class="target-specs">
          <div class="target-spec-line">Rise/Set ≥30°: <strong>${escapeHtml(target.rise_above_min)} – ${escapeHtml(target.set_below_min)}</strong></div>
          <div class="target-spec-line">Peak Alt: <strong>${escapeHtml(target.peak_alt_deg)}°</strong> (${escapeHtml(target.peak_time)})</div>
          <div class="target-spec-line">Best Window: <strong>${escapeHtml(target.best_window)}</strong></div>
          <div class="target-spec-line">Moon Sep: <strong>${escapeHtml(target.moon_separation_deg)}°</strong> · Size ${escapeHtml(target.size_arcmin)}</div>
        </div>
        <div class="starting-point">${escapeHtml(target.starting_point)}</div>
      </article>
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

  function renderNightCard(night) {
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
      dsBand.className
    );

    const lnRows = renderSubscoreRows(
      [
        { label: "Phase & Relief", value: night.lunar.subscores.phase_relief, max: 40 },
        { label: "Alt & Evening", value: night.lunar.subscores.altitude_duration, max: 30 },
        { label: "Cloud Cover", value: night.lunar.subscores.cloud, max: 20 },
        { label: "Steadiness", value: night.lunar.subscores.steadiness, max: 10 },
      ],
      lnBand.className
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

    const targetsHtml =
      night.targets && night.targets.length > 0
        ? night.targets.map(renderDeepSkyTarget).join("")
        : `<p class="metric-sub">No catalog targets cleared ≥30° for at least 1 hour during darkness.</p>`;

    const lunarTargetHtml = renderLunarTarget(night.lunar_target, night.moon);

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
            <span class="metric-label">Cloud (Weighted)</span>
            <span class="metric-value">${escapeHtml(night.weather_dark.effective_cloud_pct)}%</span>
            <span class="metric-sub">L ${escapeHtml(night.weather_dark.cloud_low_pct)}% · M ${escapeHtml(night.weather_dark.cloud_mid_pct)}% · H ${escapeHtml(night.weather_dark.cloud_high_pct)}%</span>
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

        <section aria-label="Top Deep-Sky Targets">
          <h3 class="section-heading">Top Deep-Sky Targets (≥30° Floor)</h3>
          <div class="targets-list">${targetsHtml}</div>
        </section>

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

  function showError(message) {
    ERROR_DETAIL.textContent = message;
    ERROR_BANNER.classList.remove("hidden");
    NIGHTS_GRID.innerHTML = "";
    WEEK_STRIP.innerHTML = "";
    LAST_UPDATED.textContent = "Unavailable";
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

  async function init() {
    setupNightVisionToggle();
    try {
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

      if (data.location) {
        LOCATION_META.textContent = `${data.location.name} (${data.location.latitude}°, ${data.location.longitude}° · ${data.location.elevation_m}m) · ≥${data.min_altitude_deg}° Horizon Floor · ${data.location.timezone_label}`;
      }
      if (data.hardware) {
        FOV_META.textContent = `FOV ${data.hardware.fov_deg} (${data.hardware.fov_arcmin})`;
      }
      LAST_UPDATED.textContent = data.generated_at_display || data.generated_at_iso || "Unknown";

      renderWeekStrip(data.nights);
      NIGHTS_GRID.innerHTML = data.nights.map(renderNightCard).join("");
    } catch (err) {
      showError(`Could not load ./data.json (${err && err.message ? err.message : String(err)}).`);
    }
  }

  init();
})();
