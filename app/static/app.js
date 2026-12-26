"use strict";

(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const whole = new Intl.NumberFormat("en-US");
  const price = (value) => usd.format(value);

  const CURRENTS = [
    { value: "AC", title: "Standard (AC)", sub: "Street, car park, destination · up to 43 kW" },
    { value: "DC", title: "Fast (DC)", sub: "Rapid and motorway hubs · 50 kW and up" },
  ];
  const POWER_CHOICES = { AC: [3.7, 7, 11, 22, 43], DC: [50, 100, 150, 250, 350] };
  const GROUPS = [
    ["country", "Country"],
    ["operator", "Operator"],
    ["current", "AC / DC"],
    ["usage_type", "Access"],
    ["status", "Status"],
  ];
  const NUMERIC_FIELDS = ["latitude", "longitude", "max_power_kw", "number_of_points", "year_listed"];

  const state = { options: null, model: null, insights: null, station: {}, result: null, energy: 40, groupBy: "country" };
  let requestController = null;
  let debounceTimer = null;

  // ---------- Theme ----------
  const root = document.documentElement;
  const storedTheme = localStorage.getItem("theme");
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)");
  const applyTheme = (theme) => { root.dataset.theme = theme; };
  applyTheme(storedTheme || (prefersDark.matches ? "dark" : "light"));
  prefersDark.addEventListener("change", (event) => {
    if (!localStorage.getItem("theme")) applyTheme(event.matches ? "dark" : "light");
  });

  // ---------- Helpers ----------
  async function getJSON(url, init) {
    const response = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
    if (!response.ok) {
      let message = `Request failed (${response.status})`;
      try {
        const body = await response.json();
        if (Array.isArray(body.detail)) message = body.detail.map((d) => d.msg || d).join(". ");
        else if (body.detail) message = body.detail;
      } catch { /* keep default message */ }
      throw new Error(message);
    }
    return response.json();
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key === "style") Object.assign(node.style, value);
      else node.setAttribute(key, value === true ? "" : value);
    }
    for (const child of [].concat(children)) if (child) node.append(child);
    return node;
  }

  function showError(message) {
    $("#error-text").textContent = message;
    $("#error-banner").hidden = false;
  }
  function clearError() { $("#error-banner").hidden = true; }

  const pct = (value, min, max) => `${Math.min(100, Math.max(0, ((value - min) / (max - min || 1)) * 100))}%`;

  // ---------- Tabs ----------
  const tabs = $$(".tab");
  function selectTab(tab, { focus = false, updateHash = true } = {}) {
    for (const other of tabs) {
      const selected = other === tab;
      other.setAttribute("aria-selected", String(selected));
      other.tabIndex = selected ? 0 : -1;
      $(`#${other.getAttribute("aria-controls")}`).hidden = !selected;
    }
    if (focus) tab.focus();
    if (updateHash) history.replaceState(null, "", `#${tab.id.replace("tab-", "")}`);
    updateMobileBar();
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(tab));
    tab.addEventListener("keydown", (event) => {
      const moves = { ArrowRight: 1, ArrowLeft: -1, Home: -index, End: tabs.length - 1 - index };
      if (!(event.key in moves)) return;
      event.preventDefault();
      selectTab(tabs[(index + moves[event.key] + tabs.length) % tabs.length], { focus: true });
    });
  });
  const initialTab = $(`#tab-${location.hash.slice(1)}`);
  if (initialTab) selectTab(initialTab, { updateHash: false });

  $(".theme-toggle").addEventListener("click", () => {
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("theme", next);
    applyTheme(next);
  });

  // ---------- Radio groups (cards, chips, segmented) ----------
  function radioGroup(container, items, current, onChange, render) {
    container.replaceChildren();
    const buttons = items.map((item) => {
      const button = el("button", { type: "button", role: "radio", "aria-checked": String(item.value === current), tabindex: item.value === current ? 0 : -1, "data-value": item.value });
      render(button, item);
      button.addEventListener("click", () => choose(button));
      return button;
    });
    function choose(button, focus = false) {
      for (const other of buttons) {
        const selected = other === button;
        other.setAttribute("aria-checked", String(selected));
        other.tabIndex = selected ? 0 : -1;
      }
      if (focus) button.focus();
      onChange(button.dataset.value);
    }
    container.addEventListener("keydown", (event) => {
      const moves = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
      if (!(event.key in moves)) return;
      event.preventDefault();
      const index = buttons.indexOf(document.activeElement);
      const next = buttons[(Math.max(index, 0) + moves[event.key] + buttons.length) % buttons.length];
      choose(next, true);
    });
    container.append(...buttons);
  }

  // ---------- Form ----------
  function countryInfo(country = state.station.country) {
    return state.options.countries[country] || {};
  }

  function operatorsFor(country) {
    const own = countryInfo(country).operators || [];
    const others = state.options.categorical.operator.filter((name) => !own.includes(name));
    return { own, others };
  }

  const TYPICAL_POWER = { AC: 22, DC: 50 };
  function fitPower(current, power) {
    const list = POWER_CHOICES[current] || POWER_CHOICES.AC;
    return list.includes(power) ? power : TYPICAL_POWER[current] ?? list[0];
  }

  const priceSpan = (low, high, format = price) =>
    format(low) === format(high) ? format(low) : `${format(low)} – ${format(high)}`;

  // What this operator's real chargers in this country usually look like.
  function typicalFor(station) {
    return state.options.typical?.[station.country]?.[station.operator] || null;
  }

  // Fill power, access, status, charge points and year from the operator's
  // most common real charger. Unless keepCurrent is set, also pick the
  // charging type (AC or DC) that the operator runs most.
  function applyTypical(station, { keepCurrent = false } = {}) {
    const typical = typicalFor(station);
    if (!typical) return;
    const counts = typical.count || {};
    if (!keepCurrent) {
      const main = Object.keys(counts).filter((c) => c in POWER_CHOICES).sort((a, b) => counts[b] - counts[a])[0];
      if (main) station.current = main;
    }
    const values = typical[station.current];
    if (!values) return;
    const known = state.options.categorical;
    for (const field of ["usage_type", "status"]) {
      if (values[field] && known[field].includes(values[field])) station[field] = values[field];
    }
    if (values.max_power_kw) station.max_power_kw = values.max_power_kw;
    if (values.number_of_points) station.number_of_points = Math.round(values.number_of_points);
    if (values.year_listed) station.year_listed = Math.round(values.year_listed);
  }

  function powerChoices() {
    const s = state.station;
    const list = [...POWER_CHOICES[s.current]];
    if (!list.includes(s.max_power_kw)) list.push(s.max_power_kw);
    return list.sort((a, b) => a - b);
  }

  function placeIn(station, country) {
    const info = countryInfo(country);
    station.country = country;
    station.operator = (info.operators || [])[0] || station.operator;
    if (typeof info.latitude === "number") station.latitude = info.latitude;
    if (typeof info.longitude === "number") station.longitude = info.longitude;
    applyTypical(station);
  }

  function defaults() {
    const { categorical_defaults: cat, numeric } = state.options;
    const station = { ...cat };
    for (const field of NUMERIC_FIELDS) station[field] = numeric[field].default;
    if (!(station.current in POWER_CHOICES)) station.current = "AC";
    station.max_power_kw = fitPower(station.current, station.max_power_kw);
    station.number_of_points = Math.round(station.number_of_points);
    station.year_listed = Math.round(station.year_listed);
    placeIn(station, station.country);
    return station;
  }

  function fillSelect(select, values, current, label = (v) => v) {
    select.replaceChildren(...values.map((value) => el("option", { value, text: label(value), selected: String(value) === String(current) })));
  }

  function buildOperators() {
    const s = state.station;
    const { own, others } = operatorsFor(s.country);
    const option = (value) => el("option", { value, text: value === "Unknown" ? "Not listed / unknown" : value, selected: value === s.operator });
    const select = $("#operator");
    select.replaceChildren(
      el("optgroup", { label: `In ${s.country}` }, own.map(option)),
      others.length ? el("optgroup", { label: "Other operators" }, others.map(option)) : null,
    );
    const info = countryInfo();
    $("#operator-hint").textContent = info.count ? `${whole.format(info.count)} priced chargers in ${s.country}, ${own.length} operators` : "";
  }

  function buildPower() {
    const s = state.station;
    radioGroup($("#max_power_kw"), powerChoices().map((value) => ({ value: String(value) })), String(s.max_power_kw), (value) => update("max_power_kw", Number(value)), (button, { value }) => {
      button.className = "chip";
      button.textContent = `${value} kW`;
    });
  }

  function buildForm() {
    const { categorical: cat, numeric } = state.options;
    const s = state.station;

    fillSelect($("#country"), cat.country, s.country);
    buildOperators();
    fillSelect($("#usage_type"), cat.usage_type, s.usage_type, (v) => (v === "(Unknown)" ? "Not stated" : v));
    fillSelect($("#status"), cat.status.filter((v) => v !== "Unknown"), s.status);
    const years = range(numeric.year_listed.min, numeric.year_listed.max).reverse();
    fillSelect($("#year_listed"), years, s.year_listed);

    radioGroup($("#current"), CURRENTS, s.current, (value) => {
      s.current = value;
      if (typicalFor(s)?.[value]) applyTypical(s, { keepCurrent: true });
      else s.max_power_kw = fitPower(value, s.max_power_kw);
      syncDetails();
      scheduleEstimate();
    }, (button, { title, sub }) => {
      button.className = "choice";
      button.append(el("span", { class: "choice-title", text: title }), el("span", { class: "choice-sub", text: sub }));
    });
    buildPower();

    const points = $("#number_of_points");
    points.min = 1;
    points.max = 500;
    points.value = s.number_of_points;
    $("#latitude").value = s.latitude;
    $("#longitude").value = s.longitude;
  }

  // Push station values set in code (typical values) back into the controls.
  function syncDetails() {
    const s = state.station;
    for (const id of ["usage_type", "status", "year_listed"]) $(`#${id}`).value = String(s[id]);
    $("#number_of_points").value = s.number_of_points;
    for (const button of $$("#current [role=radio]")) {
      const selected = button.dataset.value === s.current;
      button.setAttribute("aria-checked", String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    buildPower();
    const count = typicalFor(s)?.count?.[s.current];
    const kind = s.current === "DC" ? "fast (DC)" : "standard (AC)";
    $("#typical-note").textContent = count
      ? `Filled in from the ${whole.format(count)} ${kind} ${count === 1 ? "charger" : "chargers"} ${s.operator} runs in ${s.country}. Change anything that differs.`
      : "";
  }

  function range(min, max) {
    const values = [];
    for (let v = Math.round(min); v <= Math.round(max); v += 1) values.push(v);
    return values;
  }

  function update(field, value) {
    state.station[field] = value;
    scheduleEstimate();
  }

  function bindForm() {
    $("#country").addEventListener("change", (e) => {
      placeIn(state.station, e.target.value);
      buildOperators();
      syncDetails();
      $("#latitude").value = state.station.latitude;
      $("#longitude").value = state.station.longitude;
      $$(".input").forEach((input) => input.removeAttribute("aria-invalid"));
      scheduleEstimate();
    });
    $("#operator").addEventListener("change", (e) => {
      state.station.operator = e.target.value;
      applyTypical(state.station);
      syncDetails();
      scheduleEstimate();
    });
    for (const id of ["usage_type", "status"]) $(`#${id}`).addEventListener("change", (e) => update(id, e.target.value));
    $("#year_listed").addEventListener("change", (e) => update("year_listed", Number(e.target.value)));

    const points = $("#number_of_points");
    const setPoints = (value) => {
      const clamped = Math.min(Number(points.max), Math.max(Number(points.min), Math.round(value) || Number(points.min)));
      points.value = clamped;
      update("number_of_points", clamped);
    };
    points.addEventListener("change", () => setPoints(Number(points.value)));
    for (const button of $$(".stepper-btn")) {
      button.addEventListener("click", () => setPoints(Number(points.value) + Number(button.dataset.step)));
    }

    for (const id of ["latitude", "longitude"]) {
      const input = $(`#${id}`);
      input.addEventListener("input", () => {
        const value = Number(input.value);
        const valid = input.value !== "" && value >= Number(input.min) && value <= Number(input.max);
        input.setAttribute("aria-invalid", String(!valid));
        if (valid) update(id, value);
      });
    }

    $("#station-form").addEventListener("submit", (event) => {
      event.preventDefault();
      estimate();
    });
    $("#station-form").addEventListener("reset", (event) => {
      event.preventDefault();
      state.station = defaults();
      buildForm();
      syncDetails();
      $$(".input").forEach((input) => input.removeAttribute("aria-invalid"));
      estimate();
    });
  }

  // ---------- Estimate ----------
  function scheduleEstimate() {
    clearTimeout(debounceTimer);
    $("#result").setAttribute("aria-busy", "true");
    debounceTimer = setTimeout(estimate, 120);
  }

  async function estimate() {
    clearTimeout(debounceTimer);
    requestController?.abort();
    requestController = new AbortController();
    $("#result").setAttribute("aria-busy", "true");
    try {
      const result = await getJSON("/api/predict", { method: "POST", body: JSON.stringify(state.station), signal: requestController.signal });
      state.result = result;
      clearError();
      renderResult();
      updateMobileBar();
    } catch (error) {
      if (error.name !== "AbortError") showError(`Couldn't get an estimate: ${error.message}`);
    } finally {
      $("#result").setAttribute("aria-busy", "false");
    }
  }

  function localPrice(value, code) {
    try {
      return new Intl.NumberFormat("en-US", { style: "currency", currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
    } catch {
      return `${value.toFixed(2)} ${code}`;
    }
  }

  function similarLabel(similar) {
    const s = state.station;
    const kind = s.current === "DC" ? "fast (DC)" : "standard (AC)";
    const count = whole.format(similar.count);
    switch (similar.scope) {
      case "operator_current": return `${count} ${kind} chargers run by ${s.operator} in ${s.country}`;
      case "country_current": return `${count} ${kind} chargers in ${s.country}`;
      case "country": return `${count} chargers in ${s.country}`;
      default: return `all ${count} chargers`;
    }
  }

  function renderResult() {
    const r = state.result;
    if (!r) return;
    const { overall, similar_stations: similar } = r;
    $("#price").textContent = price(r.estimate);
    $("#mobile-price").textContent = `${price(r.estimate)} / kWh`;
    $("#local").textContent = r.local ? `≈ ${localPrice(r.local.estimate, r.local.code)} per kWh in local currency` : "";
    $("#range").textContent = price(similar.p25) === price(similar.p75)
      ? `Comparable real chargers mostly list ${price(similar.p25)} per kWh.`
      : `Comparable real chargers list ${priceSpan(similar.p25, similar.p75)} per kWh.`;

    const cents = Math.round(r.difference_from_median * 100);
    $("#delta").textContent = cents === 0 ? "About the same as the typical charger" : `${Math.abs(cents)}¢ ${cents > 0 ? "above" : "below"} the median charger (${price(overall.median)})`;

    const min = overall.min;
    const max = overall.max;
    $("#scale-min").textContent = price(min);
    $("#scale-max").textContent = price(max);
    $("#scale-you").style.left = pct(r.estimate, min, max);
    $("#scale-avg").style.left = pct(overall.median, min, max);
    const band = $("#scale-band");
    band.style.left = pct(similar.p25, min, max);
    band.style.width = `calc(${pct(similar.p75, min, max)} - ${pct(similar.p25, min, max)})`;
    band.hidden = false;
    $("#band-label").textContent = `Middle half of ${similarLabel(similar)}: ${priceSpan(similar.p25, similar.p75)}`;
    renderTotal();
  }

  function renderTotal() {
    const r = state.result;
    $("#energy-out").textContent = state.energy;
    $$(".presets .chip").forEach((chip) => chip.setAttribute("aria-pressed", String(Number(chip.dataset.energy) === state.energy)));
    if (!r) return;
    const similar = r.similar_stations;
    $("#total").textContent = price(r.estimate * state.energy);
    let note = `for ${state.energy} kWh. Comparable chargers: ${priceSpan(similar.p25 * state.energy, similar.p75 * state.energy)}.`;
    if (r.local) note += ` About ${localPrice(r.local.estimate * state.energy, r.local.code)} locally.`;
    $("#total-note").textContent = note;
  }

  function bindCalculator() {
    const slider = $("#energy");
    slider.addEventListener("input", () => {
      state.energy = Number(slider.value);
      renderTotal();
    });
    for (const chip of $$(".presets .chip")) {
      chip.addEventListener("click", () => {
        state.energy = Number(chip.dataset.energy);
        slider.value = state.energy;
        renderTotal();
      });
    }
  }

  // ---------- Reliability & model card ----------
  function renderModel() {
    const { metrics = {}, training_rows: rows, dataset_md5: md5 } = state.model;
    const rmse = metrics.rmse;
    const base = metrics.mean_baseline_rmse;
    const r2 = metrics.r2;
    let text = "Test results for this model aren't available yet.";
    let skill = text;
    if (typeof rmse === "number" && typeof r2 === "number") {
      const tested = metrics.n_test_samples ? `${whole.format(metrics.n_test_samples)} real chargers it had never seen` : "real chargers it had never seen";
      if (r2 < 0.1) {
        text = `Low. On ${tested}, its typical error was ${price(rmse)} per kWh${typeof base === "number" ? `, about the same as always guessing the average price (${price(base)})` : ""}. The charger details explain very little of the price, so treat this as a typical-price guide, not a quote.`;
        skill = `In testing, the model was not more accurate than quoting the average price (R² ${r2.toFixed(3)}). In this data, charger details barely affect the price.`;
      } else {
        text = `Good. On ${tested}, its typical error was ${price(rmse)} per kWh${typeof base === "number" ? ` (guessing the median every time would be off by ${price(base)})` : ""}, and it explains ${Math.round(r2 * 100)}% of the variation in listed prices. Operators can change tariffs at any time, so check the price at the charger.`;
        skill = `In testing on chargers it had not seen, the typical error was ${price(rmse)} per kWh and it explained ${Math.round(r2 * 100)}% of the price variation (R² ${r2.toFixed(2)}). Country, operator and AC/DC matter most.`;
      }
    }
    $("#reliability-text").textContent = text;
    $("#about-skill").textContent = skill;
    $("#about-rows").textContent = whole.format(rows);

    const facts = [
      ["Model", `Random forest · ${metrics.n_estimators ?? "–"} trees · max depth ${metrics.max_depth ?? "–"}`],
      ["Trained on", `${whole.format(rows)} chargers · ${state.model.countries} countries · ${whole.format(state.model.operators)} operators`],
      ["Tested on", metrics.n_test_samples ? `${whole.format(metrics.n_test_samples)} held-out chargers` : "–"],
      ["Data", "Open Charge Map contributors, CC BY 4.0 · listed tariffs, USD at ECB rates of 24 Dec 2026"],
      ["Typical error (RMSE)", typeof rmse === "number" ? `${price(rmse)} / kWh` : "–"],
      ["Guessing the training mean", typeof base === "number" ? `${price(base)} / kWh` : "–"],
      ["Mean absolute error", typeof metrics.mae === "number" ? `${price(metrics.mae)} / kWh` : "–"],
      ["R² (1 = perfect, 0 = no better than average)", typeof r2 === "number" ? r2.toFixed(4) : "–"],
      ["Random seed", metrics.seed ?? "–"],
      ["Dataset version (MD5)", md5, true],
      ["Trained at commit", metrics.commit_sha ? metrics.commit_sha.slice(0, 12) : null, true],
    ];
    $("#facts").replaceChildren(...facts.filter(([, value]) => value !== null && value !== undefined).map(([term, value, code]) =>
      el("div", {}, [el("dt", { text: term }), el("dd", {}, code ? el("code", { text: value }) : String(value))])));
  }

  // ---------- Explore ----------
  function renderInsights() {
    const { overall, histogram, rows } = state.insights;
    $("#explore-rows").textContent = whole.format(rows);
    $("#intro-countries").textContent = state.model.countries;
    const kpis = [
      ["Chargers", whole.format(rows), `in ${state.model.countries} countries`],
      ["Median price", price(overall.median), "per kWh · half list less, half more"],
      ["Typical range", `${price(overall.p25)} – ${price(overall.p75)}`, "middle half of chargers"],
      ["Operators", whole.format(state.model.operators), "networks and site owners"],
    ];
    $("#kpis").replaceChildren(...kpis.map(([label, value, sub]) =>
      el("div", { class: "card kpi" }, [el("p", { class: "kpi-label", text: label }), el("p", { class: "kpi-value", text: value }), el("p", { class: "kpi-sub", text: sub })])));

    const peak = Math.max(...histogram.map((b) => b.count));
    const hist = $("#histogram");
    hist.setAttribute("aria-label", `Histogram of ${whole.format(rows)} charger prices from ${price(overall.min)} to ${price(overall.max)} per kWh.`);
    hist.replaceChildren(...histogram.map((b) => el("div", {
      class: "histogram-bar",
      style: { height: `${(b.count / peak) * 100}%` },
      title: `${price(b.start)} – ${price(b.end)}: ${whole.format(b.count)} chargers`,
    }, el("span", { text: b.count >= peak * 0.999 ? whole.format(b.count) : "" }))));
    $("#histogram-axis").replaceChildren(...histogram.map((b, i) => el("span", { text: i % 2 === 0 ? `$${b.start.toFixed(2).replace(/^0/, "")}` : "" })));

    radioGroup($("#group-by"), GROUPS.map(([value, label]) => ({ value, label })), state.groupBy, (value) => {
      state.groupBy = value;
      renderBars();
    }, (button, { label }) => { button.textContent = label; });
    renderBars();
  }

  function renderBars() {
    const rows = state.insights.by[state.groupBy];
    const median = state.insights.overall.median;
    const top = Math.max(...rows.map((r) => r.median), median) * 1.1;
    $("#bars-hint").textContent = state.groupBy === "operator"
      ? "The 15 operators with the most priced chargers. The dashed line marks the overall median."
      : "The dashed line marks the overall median.";
    $("#bars").replaceChildren(...rows.map((row) => el("li", { class: "bar-row" }, [
      el("span", { class: "bar-name", title: row.name, text: row.name }),
      el("span", { class: "bar-track", "aria-hidden": "true" }, [
        el("span", { class: "bar-fill", style: { width: `${(row.median / top) * 100}%` } }),
        el("span", { class: "bar-avg", style: { left: `${(median / top) * 100}%` } }),
      ]),
      el("span", { class: "bar-value" }, [price(row.median), el("span", { class: "bar-count", text: `${whole.format(row.count)} chargers` })]),
    ])));
  }

  // ---------- Mobile summary bar ----------
  function updateMobileBar() {
    const bar = $("#mobile-bar");
    const onEstimate = !$("#panel-estimate").hidden;
    const rect = $("#result").getBoundingClientRect();
    const resultVisible = rect.top < window.innerHeight && rect.bottom > 0;
    bar.classList.toggle("visible", onEstimate && !resultVisible && Boolean(state.result));
  }
  let barFrame = 0;
  const queueMobileBar = () => {
    cancelAnimationFrame(barFrame);
    barFrame = requestAnimationFrame(updateMobileBar);
  };
  window.addEventListener("scroll", queueMobileBar, { passive: true });
  window.addEventListener("resize", queueMobileBar);

  // ---------- Start ----------
  async function start() {
    clearError();
    try {
      const [options, model, insights] = await Promise.all([getJSON("/api/options"), getJSON("/api/model"), getJSON("/api/insights")]);
      Object.assign(state, { options, model, insights });
      state.station = defaults();
      buildForm();
      syncDetails();
      renderModel();
      renderInsights();
      await estimate();
    } catch (error) {
      showError(`The estimator couldn't load: ${error.message}`);
    }
  }

  $("#retry").addEventListener("click", () => (state.options ? estimate() : start()));
  bindForm();
  bindCalculator();
  renderTotal();
  start();
})();
