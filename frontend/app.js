/* ==========================================================================
   StockWise — Frontend Application Logic
   Live API: https://stockwise-d52g.onrender.com (read-only contract)
   ========================================================================== */

(() => {
  "use strict";

  const API_BASE_URL = "https://stockwise-d52g.onrender.com";
  const DEFAULT_SKU = "85123A";
  const WAKE_NOTICE_MS = 3000;
  const HEALTH_TIMEOUT_MS = 75000;
  const REQUEST_TIMEOUT_MS = 30000;
  const LIVE_DEBOUNCE_MS = 380;

  const STATUS_STYLE = {
    "REORDER NOW": { badge: "status-reorder", hero: "decision-reorder" },
    "LOW BUFFER": { badge: "status-low", hero: "decision-low" },
    "HEALTHY": { badge: "status-healthy", hero: "decision-healthy" },
    "OVERSTOCKED": { badge: "status-overstock", hero: "decision-overstock" },
  };

  // State
  const state = {
    skus: [],
    skuMap: new Map(),
    metricsData: null,
    selectedSkuCode: null,
    highlightedComboIndex: -1,
    comboFiltered: [],
    tableSearch: "",
    abcFilter: "ALL",
    sortKey: "total_sold",
    sortDir: "desc",
    simAbortController: null,
    debounceTimer: null,
    wakeTimer: null,
    elapsedInterval: null,
    bootStartMs: 0,
    chart: null,
    isDirty: false,
  };

  // DOM References
  const el = {
    apiPill: document.getElementById("api-status-pill"),
    apiText: document.getElementById("api-status-text"),

    banner: document.getElementById("system-banner"),
    bannerSpinner: document.getElementById("banner-spinner"),
    bannerTitle: document.getElementById("banner-title"),
    bannerMessage: document.getElementById("banner-message"),
    bannerTimer: document.getElementById("banner-timer"),
    bannerRetryBtn: document.getElementById("banner-retry-btn"),

    // Combobox
    skuCombobox: document.getElementById("sku-combobox"),
    skuSearchInput: document.getElementById("sku-search-input"),
    skuDropdownToggle: document.getElementById("sku-dropdown-toggle"),
    skuDropdownList: document.getElementById("sku-dropdown-list"),
    selectedPreview: document.getElementById("selected-sku-preview"),
    previewCode: document.getElementById("preview-code"),
    previewDesc: document.getElementById("preview-desc"),

    // Controls
    stockInput: document.getElementById("current-stock-input"),
    stockDecBtn: document.getElementById("stock-dec-btn"),
    stockIncBtn: document.getElementById("stock-inc-btn"),
    presetChips: Array.from(document.querySelectorAll(".preset-chip")),
    leadTimeSlider: document.getElementById("lead-time-slider"),
    leadTimeValue: document.getElementById("lead-time-value"),
    safetySlider: document.getElementById("safety-buffer-slider"),
    safetyValue: document.getElementById("safety-buffer-value"),
    priceSlider: document.getElementById("price-change-slider"),
    priceValue: document.getElementById("price-change-value"),
    resetParamsBtn: document.getElementById("reset-params-btn"),
    runSimBtn: document.getElementById("run-sim-btn"),
    runSimSpinner: document.getElementById("run-sim-spinner"),
    runSimLabel: document.getElementById("run-sim-label"),
    liveUpdateToggle: document.getElementById("live-update-toggle"),

    // Recommendation Output
    simOutputPanel: document.getElementById("sim-output-panel"),
    simSkeleton: document.getElementById("sim-skeleton"),
    simResults: document.getElementById("sim-results"),
    statusBadge: document.getElementById("status-badge"),
    statusText: document.getElementById("status-text"),
    decisionHero: document.getElementById("decision-hero"),
    decisionHeadline: document.getElementById("decision-headline"),
    decisionReason: document.getElementById("decision-reason"),
    weeksCoverChip: document.getElementById("weeks-cover-chip"),
    outWeeklyDemand: document.getElementById("out-weekly-demand"),
    outLeadDemand: document.getElementById("out-lead-demand"),
    outSafetyStock: document.getElementById("out-safety-stock"),
    outTargetStock: document.getElementById("out-target-stock"),
    metaSkuCode: document.getElementById("meta-sku-code"),
    metaSkuDesc: document.getElementById("meta-sku-desc"),
    metaPrice: document.getElementById("meta-price"),
    metaReturnRate: document.getElementById("meta-return-rate"),
    metaTotalSold: document.getElementById("meta-total-sold"),
    priceDeltaPill: document.getElementById("price-delta-pill"),
    chartCanvas: document.getElementById("stock-comparison-chart"),

    // Products Table
    tableSearchInput: document.getElementById("table-search-input"),
    tableSearchClear: document.getElementById("table-search-clear"),
    abcFilterGroup: document.getElementById("abc-filter-group"),
    tableShowingLabel: document.getElementById("table-showing-label"),
    tableHeaders: Array.from(document.querySelectorAll(".sku-table th.sortable")),
    tableBody: document.getElementById("sku-table-body"),

    // Model Details Modal
    openModalBtn: document.getElementById("open-model-modal-btn"),
    closeModalBtn: document.getElementById("close-model-modal-btn"),
    modalOverlay: document.getElementById("model-modal-overlay"),
    modalBody: document.getElementById("modal-metrics-body"),
    modalFooterMeta: document.getElementById("modal-meta-footer"),

    toastContainer: document.getElementById("toast-container"),
  };

  /* ------------------------------------------------------------------------
     Helpers
     ------------------------------------------------------------------------ */
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatNumber(val, decimals = 0) {
    const num = Number(val);
    if (!Number.isFinite(num)) return "—";
    return num.toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function formatWhole(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return "0";
    return Math.round(num).toLocaleString("en-US");
  }

  function formatCurrency(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return "—";
    const decimals = Math.abs(num) >= 1000 ? 0 : 2;
    return `£${num.toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    })}`;
  }

  function formatPercent(val, decimals = 1) {
    const num = Number(val);
    if (!Number.isFinite(num)) return "—";
    return `${num.toFixed(decimals)}%`;
  }

  function showToast(message, type = "info") {
    const toast = document.createElement("div");
    toast.className = `toast ${type === "error" ? "toast-error" : type === "success" ? "toast-success" : ""}`;
    toast.textContent = message;
    el.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(8px)";
      toast.style.transition = "all 200ms ease";
      setTimeout(() => toast.remove(), 220);
    }, 3000);
  }

  async function fetchJson(path, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const externalSignal = options.signal;
    const onAbort = () => controller.abort();

    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener("abort", onAbort, { once: true });
    }

    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(`${API_BASE_URL}${path}`, {
        ...options,
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          ...(options.body ? { "Content-Type": "application/json" } : {}),
          ...(options.headers || {}),
        },
      });

      if (!response.ok) {
        let detail = `HTTP ${response.status}`;
        try {
          const body = await response.json();
          if (body && body.detail) detail = String(body.detail);
        } catch {
          // ignore
        }
        throw new Error(detail);
      }

      return await response.json();
    } finally {
      clearTimeout(timeoutId);
      if (externalSignal) externalSignal.removeEventListener("abort", onAbort);
    }
  }

  /* ------------------------------------------------------------------------
     Minimal Status Pill & Cold-Start Banner
     ------------------------------------------------------------------------ */
  function clearWakeTimers() {
    if (state.wakeTimer) {
      clearTimeout(state.wakeTimer);
      state.wakeTimer = null;
    }
    if (state.elapsedInterval) {
      clearInterval(state.elapsedInterval);
      state.elapsedInterval = null;
    }
  }

  function setApiStatus(mode, text) {
    el.apiPill.className = `api-pill api-${mode}`;
    el.apiText.textContent = text;
  }

  function showWakeBanner() {
    el.banner.classList.remove("hidden", "banner-error");
    el.bannerSpinner.classList.remove("hidden");
    el.bannerRetryBtn.classList.add("hidden");
    el.bannerTimer.classList.remove("hidden");
    el.bannerTitle.textContent = "Waking up the service...";
    el.bannerMessage.textContent =
      "First load can take 20–50 seconds while the server wakes up. Hang tight.";
    setApiStatus("waking", "Waking up");

    const tick = () => {
      const sec = Math.max(0, Math.floor((Date.now() - state.bootStartMs) / 1000));
      el.bannerTimer.textContent = `${sec}s`;
    };
    tick();
    state.elapsedInterval = setInterval(tick, 1000);
  }

  function showErrorBanner(message) {
    clearWakeTimers();
    el.banner.classList.remove("hidden");
    el.banner.classList.add("banner-error");
    el.bannerSpinner.classList.add("hidden");
    el.bannerTimer.classList.add("hidden");
    el.bannerRetryBtn.classList.remove("hidden");
    el.bannerTitle.textContent = "Couldn't reach StockWise";
    el.bannerMessage.textContent = message;
    setApiStatus("offline", "Offline");
  }

  function hideBanner() {
    clearWakeTimers();
    el.banner.classList.add("hidden");
    el.banner.classList.remove("banner-error");
  }

  /* ------------------------------------------------------------------------
     Slider Visuals
     ------------------------------------------------------------------------ */
  function updateSliderTrack(slider) {
    const min = Number(slider.min);
    const max = Number(slider.max);
    const val = Number(slider.value);

    if (slider === el.priceSlider) {
      const mid = 50;
      const pct = ((val - min) / (max - min)) * 100;
      if (val < 0) {
        slider.style.background = `linear-gradient(to right, rgba(255,255,255,0.14) ${pct}%, #10b981 ${pct}%, #10b981 ${mid}%, rgba(255,255,255,0.14) ${mid}%)`;
      } else if (val > 0) {
        slider.style.background = `linear-gradient(to right, rgba(255,255,255,0.14) ${mid}%, #f59e0b ${mid}%, #f59e0b ${pct}%, rgba(255,255,255,0.14) ${pct}%)`;
      } else {
        slider.style.background = "rgba(255,255,255,0.14)";
      }
      return;
    }

    const pct = ((val - min) / (max - min)) * 100;
    slider.style.background = `linear-gradient(to right, #6366f1 0%, #38bdf8 ${pct}%, rgba(255,255,255,0.14) ${pct}%)`;
  }

  function syncControlReadouts() {
    const lead = Number(el.leadTimeSlider.value);
    const safety = Number(el.safetySlider.value);
    const price = Number(el.priceSlider.value);
    const stock = Math.max(0, Number(el.stockInput.value) || 0);

    el.leadTimeValue.textContent = `${lead} ${lead === 1 ? "wk" : "wks"}`;
    el.safetyValue.textContent = `${safety}%`;
    el.priceValue.textContent = `${price > 0 ? "+" : ""}${price}%`;
    el.priceValue.classList.toggle("val-positive", price > 0);
    el.priceValue.classList.toggle("val-negative", price < 0);

    updateSliderTrack(el.leadTimeSlider);
    updateSliderTrack(el.safetySlider);
    updateSliderTrack(el.priceSlider);

    el.presetChips.forEach((chip) => {
      chip.classList.toggle("active", Number(chip.dataset.stock) === stock);
    });
  }

  function setDirty(dirty) {
    state.isDirty = dirty;
    el.runSimBtn.classList.toggle("btn-dirty", dirty && !el.liveUpdateToggle.checked);
  }

  /* ------------------------------------------------------------------------
     Model Details Modal (from GET /metrics)
     ------------------------------------------------------------------------ */
  function renderModelModal(metricsPayload) {
    if (!metricsPayload) {
      el.modalBody.innerHTML = `<div class="modal-loading">Metrics unavailable right now.</div>`;
      el.modalFooterMeta.innerHTML = "";
      return;
    }

    const rows = Array.isArray(metricsPayload.metrics) ? [...metricsPayload.metrics] : [];
    if (rows.length === 0) {
      el.modalBody.innerHTML = `<div class="modal-loading">No benchmark rows found.</div>`;
      return;
    }

    const minWape = Math.min(...rows.map((r) => Number(r["WAPE_%"] ?? Infinity)));
    rows.sort((a, b) => Number(a["WAPE_%"]) - Number(b["WAPE_%"]));

    el.modalBody.innerHTML = rows
      .map((row) => {
        const wape = Number(row["WAPE_%"]);
        const isWinner = wape === minWape;
        return `
          <div class="model-row-card ${isWinner ? "model-winner" : ""}">
            <div class="model-row-name">
              <span>${escapeHtml(row.Model)}</span>
              ${isWinner ? `<span class="best-pill">Best</span>` : ""}
            </div>
            <div class="model-row-stats mono">
              <div class="model-stat">
                <span class="model-stat-label">WAPE</span>
                <span class="model-stat-val wape-val">${formatPercent(wape, 2)}</span>
              </div>
              <div class="model-stat">
                <span class="model-stat-label">MAE</span>
                <span class="model-stat-val">${formatNumber(row.MAE, 2)}</span>
              </div>
              <div class="model-stat">
                <span class="model-stat-label">RMSE</span>
                <span class="model-stat-val">${formatNumber(row.RMSE, 2)}</span>
              </div>
            </div>
          </div>
        `;
      })
      .join("");

    const featureCount = Array.isArray(metricsPayload.features) ? metricsPayload.features.length : 0;
    const gran = metricsPayload.granularity || "weekly";
    const lastWeek = metricsPayload.last_training_week || "—";

    el.modalFooterMeta.innerHTML = `
      <span>Cadence: ${escapeHtml(gran)}</span>
      <span>Features: ${escapeHtml(featureCount)}</span>
      <span>Last trained: ${escapeHtml(lastWeek)}</span>
    `;
  }

  function openModelModal() {
    el.modalOverlay.classList.remove("hidden");
    renderModelModal(state.metricsData);
    el.closeModalBtn.focus();
  }

  function closeModelModal() {
    el.modalOverlay.classList.add("hidden");
  }

  /* ------------------------------------------------------------------------
     Searchable Product Dropdown
     ------------------------------------------------------------------------ */
  function openCombobox() {
    el.skuCombobox.classList.add("open");
    el.skuSearchInput.setAttribute("aria-expanded", "true");
    el.skuDropdownList.classList.remove("hidden");
    renderComboboxList(el.skuSearchInput.value.trim());
  }

  function closeCombobox(restoreLabel = true) {
    el.skuCombobox.classList.remove("open");
    el.skuSearchInput.setAttribute("aria-expanded", "false");
    el.skuDropdownList.classList.add("hidden");
    state.highlightedComboIndex = -1;
    if (restoreLabel && state.selectedSkuCode) {
      const sku = state.skuMap.get(state.selectedSkuCode);
      if (sku) el.skuSearchInput.value = `${sku.StockCode} — ${sku.description}`;
    }
  }

  function renderComboboxList(query = "") {
    const q = query.toLowerCase();
    const selected = state.selectedSkuCode ? state.skuMap.get(state.selectedSkuCode) : null;
    const isExact = selected && query === `${selected.StockCode} — ${selected.description}`;

    const filtered = !q || isExact
      ? state.skus
      : state.skus.filter(
          (sku) =>
            String(sku.StockCode).toLowerCase().includes(q) ||
            String(sku.description || "").toLowerCase().includes(q)
        );

    state.comboFiltered = filtered;
    state.highlightedComboIndex = -1;

    if (filtered.length === 0) {
      el.skuDropdownList.innerHTML = `<li class="combobox-empty">No products match "${escapeHtml(query)}"</li>`;
      return;
    }

    el.skuDropdownList.innerHTML = filtered
      .map((sku, idx) => {
        const isSelected = String(sku.StockCode) === String(state.selectedSkuCode);
        return `
          <li
            class="combobox-item ${isSelected ? "selected" : ""}"
            role="option"
            aria-selected="${isSelected}"
            data-code="${escapeHtml(sku.StockCode)}"
            data-index="${idx}"
          >
            <div class="combobox-item-main">
              <span class="combobox-item-code mono">${escapeHtml(sku.StockCode)}</span>
              <span class="combobox-item-desc">${escapeHtml(sku.description || "Unnamed product")}</span>
            </div>
            <span class="combobox-item-price mono">${formatCurrency(sku.avg_price)}</span>
          </li>
        `;
      })
      .join("");
  }

  function selectSku(stockCode, options = {}) {
    const { runForecast = true, scrollToTool = false } = options;
    const code = String(stockCode);
    const sku = state.skuMap.get(code);
    if (!sku) return;

    state.selectedSkuCode = code;
    el.skuSearchInput.value = `${sku.StockCode} — ${sku.description}`;
    el.previewCode.textContent = sku.StockCode;
    el.previewDesc.textContent = sku.description || "—";
    el.selectedPreview.classList.remove("hidden");
    closeCombobox(false);

    Array.from(el.tableBody.querySelectorAll("tr.sku-row")).forEach((tr) => {
      tr.classList.toggle("active-row", tr.dataset.code === code);
    });

    if (scrollToTool) {
      document.getElementById("reorder-tool").scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }

    if (runForecast) {
      runSimulation({ preferGetIfNeutral: true });
    }
  }

  /* ------------------------------------------------------------------------
     Bar Chart: "You have", "Sales while waiting", "Ideal stock"
     ------------------------------------------------------------------------ */
  function renderComparisonChart(currentStock, leadDemand, targetStock) {
    if (typeof window.Chart === "undefined") return;

    const ctx = el.chartCanvas.getContext("2d");

    const makeGrad = (top, bottom) => {
      const g = ctx.createLinearGradient(0, 0, 0, 220);
      g.addColorStop(0, top);
      g.addColorStop(1, bottom);
      return g;
    };

    const labels = ["You have", "Sales while waiting", "Ideal stock"];
    const values = [
      Math.max(0, Number(currentStock) || 0),
      Math.max(0, Number(leadDemand) || 0),
      Math.max(0, Number(targetStock) || 0),
    ];

    if (state.chart) {
      state.chart.data.datasets[0].data = values;
      state.chart.update();
      return;
    }

    state.chart = new window.Chart(ctx, {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Units",
            data: values,
            backgroundColor: [
              makeGrad("rgba(129, 140, 248, 0.96)", "rgba(79, 70, 229, 0.34)"),
              makeGrad("rgba(251, 191, 36, 0.94)", "rgba(217, 119, 6, 0.30)"),
              makeGrad("rgba(52, 211, 153, 0.96)", "rgba(8, 145, 178, 0.32)"),
            ],
            borderColor: ["#a5b4fc", "#fde68a", "#6ee7b7"],
            borderWidth: 1.5,
            borderRadius: 11,
            borderSkipped: false,
            barPercentage: 0.52,
            categoryPercentage: 0.72,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 400, easing: "easeOutQuart" },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "rgba(9, 14, 28, 0.96)",
            titleColor: "#ffffff",
            bodyColor: "#bae6fd",
            borderColor: "rgba(255, 255, 255, 0.22)",
            borderWidth: 1,
            padding: 12,
            cornerRadius: 10,
            titleFont: { family: '"Plus Jakarta Sans", sans-serif', weight: "700", size: 12 },
            bodyFont: { family: '"JetBrains Mono", monospace', weight: "600", size: 12 },
            callbacks: {
              label(context) {
                return ` ${formatNumber(context.parsed.y, 1)} units`;
              },
            },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            border: { color: "rgba(255, 255, 255, 0.14)" },
            ticks: {
              color: "#e2e8f0",
              font: { family: '"Plus Jakarta Sans", sans-serif', size: 12, weight: "600" },
              padding: 8,
            },
          },
          y: {
            beginAtZero: true,
            grid: { color: "rgba(255, 255, 255, 0.08)" },
            border: { display: false },
            ticks: {
              color: "#94a3b8",
              font: { family: '"JetBrains Mono", monospace', size: 11 },
              padding: 8,
              callback(value) {
                return Number(value).toLocaleString("en-US");
              },
            },
          },
        },
      },
    });
  }

  /* ------------------------------------------------------------------------
     Forecast / Reorder Check
     ------------------------------------------------------------------------ */
  function setSimLoading(loading) {
    el.runSimBtn.disabled = loading || !state.selectedSkuCode;
    el.runSimSpinner.classList.toggle("hidden", !loading);
    el.runSimLabel.textContent = loading ? "Checking..." : "Check reorder";
    el.simOutputPanel.classList.toggle("is-loading", loading);
  }

  function renderRecommendation(forecast, params, skuInfo) {
    el.simSkeleton.classList.add("hidden");
    el.simResults.classList.remove("hidden");

    const status = String(forecast.status || "HEALTHY").toUpperCase();
    const style = STATUS_STYLE[status] || STATUS_STYLE.HEALTHY;

    el.statusBadge.className = `status-badge ${style.badge}`;
    el.statusText.textContent = status;
    el.decisionHero.className = `decision-hero ${style.hero}`;

    const weekly = Number(forecast.predicted_weekly_demand) || 0;
    const leadDemand = Number(forecast.demand_during_lead_time) || 0;
    const safetyStock = Number(forecast.safety_stock) || 0;
    const targetStock = leadDemand + safetyStock;
    const reorderQty = Math.round(Number(forecast.recommended_reorder_qty) || 0);

    // Big plain-English decision headline
    el.decisionHeadline.textContent =
      reorderQty > 0
        ? `Order ${formatWhole(reorderQty)} units`
        : "No order needed";

    // One plain sentence explaining why
    el.decisionReason.textContent =
      `You'll likely sell ${formatWhole(leadDemand)} units while waiting for delivery, plus ${formatWhole(safetyStock)} backup units.`;

    // Weeks left pill
    if (weekly > 0) {
      const cover = params.current_stock / weekly;
      el.weeksCoverChip.textContent = cover > 99 ? "99+ wks left" : `${cover.toFixed(1)} wks left`;
    } else {
      el.weeksCoverChip.textContent = "Low demand";
    }

    // 4 plain-English stats
    el.outWeeklyDemand.textContent = formatNumber(weekly, 1);
    el.outLeadDemand.textContent = formatNumber(leadDemand, 1);
    el.outSafetyStock.textContent = formatNumber(safetyStock, 1);
    el.outTargetStock.textContent = formatNumber(targetStock, 1);

    // Selected product strip
    if (skuInfo) {
      el.metaSkuCode.textContent = skuInfo.StockCode;
      el.metaSkuDesc.textContent = skuInfo.description || "—";
      el.metaSkuDesc.title = skuInfo.description || "";

      const basePrice = Number(skuInfo.avg_price) || 0;
      if (params.price_change_pct !== 0) {
        const simPrice = basePrice * (1 + params.price_change_pct / 100);
        el.metaPrice.innerHTML = `${formatCurrency(basePrice)} <span class="sim-price-tag">→ ${formatCurrency(simPrice)}</span>`;
      } else {
        el.metaPrice.textContent = formatCurrency(basePrice);
      }

      el.metaReturnRate.textContent = formatPercent(skuInfo.return_rate_pct, 1);
      el.metaTotalSold.textContent = formatNumber(skuInfo.total_sold, 0);
    }

    // Optional price pill on chart header
    if (params.price_change_pct !== 0) {
      el.priceDeltaPill.classList.remove("hidden", "delta-down", "delta-up");
      el.priceDeltaPill.classList.add(params.price_change_pct < 0 ? "delta-down" : "delta-up");
      el.priceDeltaPill.textContent = `${params.price_change_pct > 0 ? "+" : ""}${params.price_change_pct}% price`;
    } else {
      el.priceDeltaPill.classList.add("hidden");
    }

    renderComparisonChart(params.current_stock, leadDemand, targetStock);
  }

  async function runSimulation({ preferGetIfNeutral = false, notify = false } = {}) {
    if (!state.selectedSkuCode) return;

    if (state.simAbortController) state.simAbortController.abort();
    state.simAbortController = new AbortController();

    const params = {
      stock_code: String(state.selectedSkuCode),
      current_stock: Math.max(0, Number(el.stockInput.value) || 0),
      lead_time_weeks: Number(el.leadTimeSlider.value),
      safety_buffer_pct: Number(el.safetySlider.value),
      price_change_pct: Number(el.priceSlider.value),
    };

    setSimLoading(true);
    setDirty(false);

    try {
      let data;
      let skuInfo = state.skuMap.get(params.stock_code) || null;

      if (preferGetIfNeutral && params.price_change_pct === 0) {
        const qs = new URLSearchParams({
          current_stock: String(params.current_stock),
          lead_time_weeks: String(params.lead_time_weeks),
          safety_buffer_pct: String(params.safety_buffer_pct),
        });
        data = await fetchJson(
          `/forecast/${encodeURIComponent(params.stock_code)}?${qs.toString()}`,
          { signal: state.simAbortController.signal }
        );
        if (data.sku) skuInfo = data.sku;
      } else {
        data = await fetchJson("/simulate", {
          method: "POST",
          body: JSON.stringify(params),
          signal: state.simAbortController.signal,
        });
      }

      if (data && data.forecast) {
        renderRecommendation(data.forecast, params, skuInfo);
        if (notify) showToast(`Updated recommendation for ${params.stock_code}`, "success");
      }
    } catch (err) {
      if (err && err.name === "AbortError") return;
      showToast(`Couldn't check reorder: ${err.message || "Request failed"}`, "error");
    } finally {
      setSimLoading(false);
    }
  }

  function onParamInput() {
    syncControlReadouts();
    setDirty(true);

    if (el.liveUpdateToggle.checked && state.selectedSkuCode) {
      if (state.debounceTimer) clearTimeout(state.debounceTimer);
      state.debounceTimer = setTimeout(() => {
        runSimulation({ preferGetIfNeutral: false });
      }, LIVE_DEBOUNCE_MS);
    }
  }

  function resetParameters() {
    el.stockInput.value = "100";
    el.leadTimeSlider.value = "2";
    el.safetySlider.value = "20";
    el.priceSlider.value = "0";
    syncControlReadouts();
    if (state.selectedSkuCode) {
      runSimulation({ preferGetIfNeutral: true, notify: true });
    }
  }

  /* ------------------------------------------------------------------------
     Your Products Table
     ------------------------------------------------------------------------ */
  function setupAbcFiltersIfNeeded() {
    const classes = Array.from(
      new Set(state.skus.map((s) => String(s.abc_class || "").toUpperCase()).filter(Boolean))
    ).sort();

    // Hide ABC filter pills if all products belong to a single class (e.g. all A)
    if (classes.length <= 1) {
      el.abcFilterGroup.classList.add("hidden");
      el.abcFilterGroup.innerHTML = "";
      state.abcFilter = "ALL";
      return;
    }

    el.abcFilterGroup.classList.remove("hidden");
    const options = ["ALL", ...classes];
    el.abcFilterGroup.innerHTML = options
      .map(
        (cls) => `
          <button class="filter-pill ${state.abcFilter === cls ? "active" : ""}" data-abc="${escapeHtml(cls)}" type="button">
            ${cls === "ALL" ? "All" : `Class ${escapeHtml(cls)}`}
          </button>
        `
      )
      .join("");

    el.abcFilterGroup.querySelectorAll(".filter-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        state.abcFilter = pill.dataset.abc;
        el.abcFilterGroup.querySelectorAll(".filter-pill").forEach((p) => {
          p.classList.toggle("active", p === pill);
        });
        renderTable();
      });
    });
  }

  function updateSortHeaders() {
    el.tableHeaders.forEach((th) => {
      const key = th.dataset.sort;
      th.classList.remove("sorted-asc", "sorted-desc");
      if (key === state.sortKey) {
        th.classList.add(state.sortDir === "asc" ? "sorted-asc" : "sorted-desc");
        th.setAttribute("aria-sort", state.sortDir === "asc" ? "ascending" : "descending");
      } else {
        th.setAttribute("aria-sort", "none");
      }
    });
  }

  function renderTable() {
    const q = state.tableSearch.trim().toLowerCase();

    const filtered = state.skus.filter((sku) => {
      if (state.abcFilter !== "ALL" && String(sku.abc_class).toUpperCase() !== state.abcFilter) {
        return false;
      }
      if (!q) return true;
      return (
        String(sku.StockCode).toLowerCase().includes(q) ||
        String(sku.description || "").toLowerCase().includes(q)
      );
    });

    const key = state.sortKey;
    const dir = state.sortDir === "asc" ? 1 : -1;
    const numericKeys = new Set(["avg_price", "return_rate_pct", "total_sold"]);

    filtered.sort((a, b) => {
      if (numericKeys.has(key)) {
        return ((Number(a[key]) || 0) - (Number(b[key]) || 0)) * dir;
      }
      return (
        String(a[key] ?? "").localeCompare(String(b[key] ?? ""), undefined, {
          numeric: true,
          sensitivity: "base",
        }) * dir
      );
    });

    el.tableShowingLabel.textContent = `${filtered.length} of ${state.skus.length}`;
    updateSortHeaders();

    if (filtered.length === 0) {
      el.tableBody.innerHTML = `
        <tr>
          <td colspan="5" class="empty-table-state">
            <strong>No products found</strong>
            <span>Try another code or product name.</span>
          </td>
        </tr>
      `;
      return;
    }

    el.tableBody.innerHTML = filtered
      .map((sku) => {
        const code = String(sku.StockCode);
        const isActive = code === String(state.selectedSkuCode);
        const ret = Number(sku.return_rate_pct) || 0;
        const retClass = ret >= 5 ? "ret-high" : ret >= 1.5 ? "ret-mid" : "ret-low";

        return `
          <tr class="sku-row ${isActive ? "active-row" : ""}" data-code="${escapeHtml(code)}" tabindex="0">
            <td class="sku-code-cell mono">${escapeHtml(code)}</td>
            <td class="sku-desc-cell">
              <div class="desc-wrap">
                <span class="desc-text" title="${escapeHtml(sku.description)}">${escapeHtml(sku.description || "—")}</span>
                <span class="row-action-hint">Check ↑</span>
              </div>
            </td>
            <td class="align-right mono">${formatCurrency(sku.avg_price)}</td>
            <td class="align-right mono return-rate-cell ${retClass}">${formatPercent(ret, 1)}</td>
            <td class="align-right mono">${formatNumber(sku.total_sold, 0)}</td>
          </tr>
        `;
      })
      .join("");
  }

  /* ------------------------------------------------------------------------
     Bootstrap
     ------------------------------------------------------------------------ */
  async function bootstrap() {
    hideBanner();
    state.bootStartMs = Date.now();
    setApiStatus("connecting", "Connecting");

    state.wakeTimer = setTimeout(showWakeBanner, WAKE_NOTICE_MS);

    try {
      await fetchJson("/health", {}, HEALTH_TIMEOUT_MS);
      hideBanner();
      setApiStatus("online", "Online");

      const [metricsData, skusData] = await Promise.all([
        fetchJson("/metrics"),
        fetchJson("/skus"),
      ]);

      state.metricsData = metricsData;
      state.skus = Array.isArray(skusData) ? skusData : [];
      state.skuMap.clear();
      for (const sku of state.skus) {
        state.skuMap.set(String(sku.StockCode), sku);
      }

      el.skuSearchInput.disabled = false;
      el.skuSearchInput.placeholder = "Search code or product name...";
      el.skuDropdownToggle.disabled = false;

      setupAbcFiltersIfNeeded();
      renderTable();

      if (state.skus.length > 0) {
        const defaultCode = state.skuMap.has(DEFAULT_SKU)
          ? DEFAULT_SKU
          : String(state.skus[0].StockCode);
        selectSku(defaultCode, { runForecast: true, scrollToTool: false });
      }
    } catch (err) {
      showErrorBanner(`Connection issue (${err.message || "Network error"}). Click try again to reconnect.`);
      el.tableBody.innerHTML = `
        <tr>
          <td colspan="5" class="empty-table-state">
            <strong>Products couldn't load</strong>
            <span>Click "Try again" above to reconnect.</span>
          </td>
        </tr>
      `;
    }
  }

  /* ------------------------------------------------------------------------
     Events
     ------------------------------------------------------------------------ */
  function bindEvents() {
    el.bannerRetryBtn.addEventListener("click", bootstrap);

    // Model details modal
    el.openModalBtn.addEventListener("click", openModelModal);
    el.closeModalBtn.addEventListener("click", closeModelModal);
    el.modalOverlay.addEventListener("click", (e) => {
      if (e.target === el.modalOverlay) closeModelModal();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !el.modalOverlay.classList.contains("hidden")) {
        closeModelModal();
      }
    });

    // Combobox
    el.skuSearchInput.addEventListener("focus", () => {
      if (!el.skuSearchInput.disabled) {
        openCombobox();
        el.skuSearchInput.select();
      }
    });

    el.skuSearchInput.addEventListener("input", () => {
      openCombobox();
      renderComboboxList(el.skuSearchInput.value.trim());
    });

    el.skuSearchInput.addEventListener("keydown", (e) => {
      if (!el.skuCombobox.classList.contains("open")) {
        if (e.key === "ArrowDown" || e.key === "Enter") openCombobox();
        return;
      }

      const items = Array.from(el.skuDropdownList.querySelectorAll(".combobox-item"));
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!items.length) return;
        state.highlightedComboIndex = (state.highlightedComboIndex + 1) % items.length;
        items.forEach((item, i) => item.classList.toggle("highlighted", i === state.highlightedComboIndex));
        items[state.highlightedComboIndex].scrollIntoView({ block: "nearest" });
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!items.length) return;
        state.highlightedComboIndex = (state.highlightedComboIndex - 1 + items.length) % items.length;
        items.forEach((item, i) => item.classList.toggle("highlighted", i === state.highlightedComboIndex));
        items[state.highlightedComboIndex].scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") {
        e.preventDefault();
        const chosen = items[state.highlightedComboIndex] || items[0];
        if (chosen && chosen.dataset.code) {
          selectSku(chosen.dataset.code, { runForecast: true });
        }
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeCombobox(true);
      }
    });

    el.skuDropdownToggle.addEventListener("click", () => {
      if (el.skuCombobox.classList.contains("open")) {
        closeCombobox(true);
      } else {
        openCombobox();
        el.skuSearchInput.focus();
      }
    });

    el.skuDropdownList.addEventListener("mousedown", (e) => {
      const item = e.target.closest(".combobox-item");
      if (!item || !item.dataset.code) return;
      e.preventDefault();
      selectSku(item.dataset.code, { runForecast: true });
    });

    document.addEventListener("click", (e) => {
      if (!el.skuCombobox.contains(e.target)) closeCombobox(true);
    });

    // Stock controls
    el.stockDecBtn.addEventListener("click", () => {
      el.stockInput.value = String(Math.max(0, (Number(el.stockInput.value) || 0) - 25));
      onParamInput();
    });

    el.stockIncBtn.addEventListener("click", () => {
      el.stockInput.value = String(Math.min(100000, (Number(el.stockInput.value) || 0) + 25));
      onParamInput();
    });

    el.presetChips.forEach((chip) => {
      chip.addEventListener("click", () => {
        el.stockInput.value = chip.dataset.stock;
        onParamInput();
      });
    });

    el.stockInput.addEventListener("input", onParamInput);
    el.stockInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runSimulation({ preferGetIfNeutral: false, notify: true });
      }
    });

    // Sliders
    el.leadTimeSlider.addEventListener("input", onParamInput);
    el.safetySlider.addEventListener("input", onParamInput);
    el.priceSlider.addEventListener("input", onParamInput);

    // Check reorder button & reset
    el.runSimBtn.addEventListener("click", () => {
      if (state.debounceTimer) clearTimeout(state.debounceTimer);
      runSimulation({ preferGetIfNeutral: false, notify: true });
    });

    el.resetParamsBtn.addEventListener("click", resetParameters);
    el.liveUpdateToggle.addEventListener("change", () => setDirty(state.isDirty));

    // Table search
    el.tableSearchInput.addEventListener("input", () => {
      state.tableSearch = el.tableSearchInput.value;
      el.tableSearchClear.classList.toggle("hidden", !state.tableSearch);
      renderTable();
    });

    el.tableSearchClear.addEventListener("click", () => {
      el.tableSearchInput.value = "";
      state.tableSearch = "";
      el.tableSearchClear.classList.add("hidden");
      el.tableSearchInput.focus();
      renderTable();
    });

    // Sort headers
    el.tableHeaders.forEach((th) => {
      th.addEventListener("click", () => {
        const key = th.dataset.sort;
        if (state.sortKey === key) {
          state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
        } else {
          state.sortKey = key;
          const isNumeric = key === "avg_price" || key === "return_rate_pct" || key === "total_sold";
          state.sortDir = isNumeric ? "desc" : "asc";
        }
        renderTable();
      });
    });

    // Table row click / enter
    el.tableBody.addEventListener("click", (e) => {
      const row = e.target.closest("tr.sku-row");
      if (!row || !row.dataset.code) return;
      selectSku(row.dataset.code, { runForecast: true, scrollToTool: true });
    });

    el.tableBody.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const row = e.target.closest("tr.sku-row");
      if (!row || !row.dataset.code) return;
      e.preventDefault();
      selectSku(row.dataset.code, { runForecast: true, scrollToTool: true });
    });
  }

  // Init
  syncControlReadouts();
  bindEvents();
  bootstrap();
})();
