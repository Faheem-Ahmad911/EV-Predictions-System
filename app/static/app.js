"use strict";

(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

  const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const whole = new Intl.NumberFormat("en-US");
  const price = (value) => usd.format(value);

  const POWER_ORDER = ["level 1", "level 2", "dc fast", "ultra-fast"];
  const GROUPS = [
    ["country", "Country"],
    ["network", "Network"],
    ["power_level", "Charger type"],
    ["status", "Status"],
    ["accessibility", "Access"],
  ];
  const NUMERIC_FIELDS = ["latitude", "longitude", "connectors_available", "max_power_kw", "install_year"];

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

  function splitLabel(label) {
    const match = /^(.*?)\s*\((.*)\)\s*$/.exec(label);
    return match ? { title: match[1], sub: match[2] } : { title: label, sub: "" };
  }

  function powerRank(label) {
    const index = POWER_ORDER.findIndex((key) => label.toLowerCase().startsWith(key));
    return index === -1 ? POWER_ORDER.length : index;
  }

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
  function defaults() {
    const { categorical_defaults: cat, numeric } = state.options;
    const station = { ...cat };
    for (const field of NUMERIC_FIELDS) station[field] = numeric[field].default;
    station.latitude = Number(station.latitude.toFixed(2));
    station.longitude = Number(station.longitude.toFixed(2));
    station.connectors_available = Math.round(station.connectors_available);
    station.install_year = Math.round(station.install_year);
    const powerChoices = numeric.max_power_kw.choices;
    if (powerChoices && !powerChoices.includes(station.max_power_kw)) {
      station.max_power_kw = powerChoices.reduce((a, b) => (Math.abs(b - station.max_power_kw) < Math.abs(a - station.max_power_kw) ? b : a));
    }
    return station;
  }

  function fillSelect(select, values, current, label = (v) => v) {
    select.replaceChildren(...values.map((value) => el("option", { value, text: label(value), selected: String(value) === String(current) })));
  }

  function buildForm() {
    const { categorical: cat, numeric } = state.options;
    const s = state.station;

    fillSelect($("#country"), cat.country, s.country);
    fillSelect($("#network"), cat.network, s.network);
    fillSelect($("#status"), cat.status, s.status);

    const years = numeric.install_year.choices || range(numeric.install_year.min, numeric.install_year.max);
    fillSelect($("#install_year"), [...years].reverse(), s.install_year, (y) => (y === years[years.length - 1] ? `${y} or newer` : String(y)));

    const levels = [...cat.power_level].sort((a, b) => powerRank(a) - powerRank(b) || a.localeCompare(b));
    radioGroup($("#power_level"), levels.map((value) => ({ value })), s.power_level, (value) => update("power_level", value), (button, { value }) => {
      const { title, sub } = splitLabel(value);
      button.className = "choice";
      button.append(el("span", { class: "choice-title", text: title }), sub ? el("span", { class: "choice-sub", text: sub }) : null);
    });

    const powers = numeric.max_power_kw.choices || [7, 22, 50, 150, 250, 350];
    radioGroup($("#max_power_kw"), powers.map((value) => ({ value: String(value) })), String(s.max_power_kw), (value) => update("max_power_kw", Number(value)), (button, { value }) => {
      button.className = "chip";
      button.textContent = `${value} kW`;
    });

    radioGroup($("#accessibility"), cat.accessibility.map((value) => ({ value })), s.accessibility, (value) => update("accessibility", value), (button, { value }) => {
      button.textContent = value;
    });

    const connectors = $("#connectors_available");
    connectors.min = Math.round(numeric.connectors_available.min);
    connectors.max = Math.round(numeric.connectors_available.max);
    connectors.value = s.connectors_available;
    $("#latitude").value = s.latitude;
    $("#longitude").value = s.longitude;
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
    for (const id of ["country", "network", "status"]) $(`#${id}`).addEventListener("change", (e) => update(id, e.target.value));
    $("#install_year").addEventListener("change", (e) => update("install_year", Number(e.target.value)));

    const connectors = $("#connectors_available");
    const setConnectors = (value) => {
      const clamped = Math.min(Number(connectors.max), Math.max(Number(connectors.min), Math.round(value) || Number(connectors.min)));
      connectors.value = clamped;
      update("connectors_available", clamped);
    };
    connectors.addEventListener("change", () => setConnectors(Number(connectors.value)));
    for (const button of $$(".stepper-btn")) {
      button.addEventListener("click", () => setConnectors(Number(connectors.value) + Number(button.dataset.step)));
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
      $$(".input").forEach((input) => input.removeAttribute("aria-invalid"));
      estimate();
    });
  }

  // ---------- Estimate ----------
  function scheduleEstimate() {
    clearTimeout(debounceTimer);
    $("#result").setAttribute("aria-busy", "true");
    debounceTimer = setTimeout(estimate, 180);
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

  function renderResult() {
    const r = state.result;
    if (!r) return;
    const { overall } = r;
    $("#price").textContent = price(r.estimate);
    $("#mobile-price").textContent = `${price(r.estimate)} / kWh`;
    const likely = likelyRange(r);
    $("#range").textContent = `${likely.label} usually charge ${price(likely.low)} – ${price(likely.high)} per kWh.`;

    const cents = Math.round(r.difference_from_average * 100);
    $("#delta").textContent = cents === 0 ? "About the same as the average station" : `${Math.abs(cents)}¢ ${cents > 0 ? "above" : "below"} the average station (${price(overall.mean)})`;

    const min = overall.min;
    const max = overall.max;
    $("#scale-min").textContent = price(min);
    $("#scale-max").textContent = price(max);
    $("#scale-you").style.left = pct(r.estimate, min, max);
    $("#scale-avg").style.left = pct(overall.mean, min, max);
    const band = $("#scale-band");
    const similar = r.similar_stations;
    if (similar) {
      band.style.left = pct(similar.p25, min, max);
      band.style.width = `calc(${pct(similar.p75, min, max)} - ${pct(similar.p25, min, max)})`;
      band.hidden = false;
      const level = splitLabel(state.station.power_level).title;
      $("#band-label").textContent = `Middle half of ${whole.format(similar.count)} similar stations (${state.station.country}, ${level}): ${price(similar.p25)} – ${price(similar.p75)}`;
    } else {
      band.hidden = true;
      $("#band-label").textContent = "No similar stations in the data";
    }
    renderTotal();
  }

  // Real-world spread: the middle half of comparable stations, not the
  // (much narrower) disagreement between the model's own trees.
  function likelyRange(r) {
    const similar = r.similar_stations;
    if (similar && similar.count >= 20) return { low: similar.p25, high: similar.p75, label: "Similar stations" };
    return { low: r.overall.p25, high: r.overall.p75, label: "Most stations" };
  }

  function renderTotal() {
    const r = state.result;
    $("#energy-out").textContent = state.energy;
    $$(".presets .chip").forEach((chip) => chip.setAttribute("aria-pressed", String(Number(chip.dataset.energy) === state.energy)));
    if (!r) return;
    const likely = likelyRange(r);
    $("#total").textContent = price(r.estimate * state.energy);
    $("#total-note").textContent = `for ${state.energy} kWh. ${likely.label} would charge ${price(likely.low * state.energy)} – ${price(likely.high * state.energy)}.`;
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
      const tested = metrics.n_test_samples ? `${whole.format(metrics.n_test_samples)} stations it had never seen` : "stations it had never seen";
      if (r2 < 0.1) {
        text = `Low. On ${tested}, its typical error was ${price(rmse)} per kWh${typeof base === "number" ? `, about the same as always guessing the average price (${price(base)})` : ""}. The station details explain very little of the price, so treat this as a typical-price guide, not a quote.`;
        skill = `In testing, the model was not more accurate than quoting the average price (R² ${r2.toFixed(3)}). In this data, station details barely affect the price.`;
      } else {
        text = `On ${tested}, its typical error was ${price(rmse)} per kWh, and it explains ${Math.round(r2 * 100)}% of the variation in price.`;
        skill = `In testing, the typical error was ${price(rmse)} per kWh (R² ${r2.toFixed(2)}).`;
      }
    }
    $("#reliability-text").textContent = text;
    $("#about-skill").textContent = skill;
    $("#about-rows").textContent = whole.format(rows);

    const facts = [
      ["Model", `Random forest · ${metrics.n_estimators ?? "–"} trees · max depth ${metrics.max_depth ?? "–"}`],
      ["Trained on", `${whole.format(rows)} stations`],
      ["Tested on", metrics.n_test_samples ? `${whole.format(metrics.n_test_samples)} held-out stations` : "–"],
      ["Typical error (RMSE)", typeof rmse === "number" ? `${price(rmse)} / kWh` : "–"],
      ["Guessing the average", typeof base === "number" ? `${price(base)} / kWh` : "–"],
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
    const kpis = [
      ["Stations", whole.format(rows), "in the training data"],
      ["Average price", price(overall.mean), "per kWh"],
      ["Median price", price(overall.median), "half pay less, half more"],
      ["Typical range", `${price(overall.p25)} – ${price(overall.p75)}`, "middle half of stations"],
    ];
    $("#kpis").replaceChildren(...kpis.map(([label, value, sub]) =>
      el("div", { class: "card kpi" }, [el("p", { class: "kpi-label", text: label }), el("p", { class: "kpi-value", text: value }), el("p", { class: "kpi-sub", text: sub })])));

    const peak = Math.max(...histogram.map((b) => b.count));
    const hist = $("#histogram");
    hist.setAttribute("aria-label", `Histogram of ${whole.format(rows)} station prices from ${price(overall.min)} to ${price(overall.max)} per kWh.`);
    hist.replaceChildren(...histogram.map((b) => el("div", {
      class: "histogram-bar",
      style: { height: `${(b.count / peak) * 100}%` },
      title: `${price(b.start)} – ${price(b.end)}: ${whole.format(b.count)} stations`,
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
    const mean = state.insights.overall.mean;
    const top = Math.max(...rows.map((r) => r.mean), mean) * 1.1;
    $("#bars").replaceChildren(...rows.map((row) => el("li", { class: "bar-row" }, [
      el("span", { class: "bar-name", title: row.name, text: row.name }),
      el("span", { class: "bar-track", "aria-hidden": "true" }, [
        el("span", { class: "bar-fill", style: { width: `${(row.mean / top) * 100}%` } }),
        el("span", { class: "bar-avg", style: { left: `${(mean / top) * 100}%` } }),
      ]),
      el("span", { class: "bar-value" }, [price(row.mean), el("span", { class: "bar-count", text: `${whole.format(row.count)} stations` })]),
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
