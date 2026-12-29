// L'Animalier — Real-Time E-commerce Dashboard (5 Views)

const VIEW_META = {
  pulso: {
    title: "Pulso en Vivo",
    question: "¿Está saludable el negocio ahora mismo?",
  },
  embudo: {
    title: "Embudo, Carritos y Pagos",
    question: "¿Dónde estamos perdiendo ventas ahora?",
  },
  rentabilidad: {
    title: "Rentabilidad, Marketing e IA",
    question: "¿Qué canales y productos generan valor real?",
  },
  operacion: {
    title: "Logística, Inventario y Devoluciones",
    question: "¿Dónde hay cuellos de botella operativos?",
  },
  clientes: {
    title: "Clientes, Mascotas y Voz del Cliente",
    question: "¿Cómo está la retención y la experiencia?",
  },
  historico: {
    title: "Evolución Histórica (Oct – Dic 2026)",
    question: "¿Cómo han evolucionado las ventas, el marketing y los eventos clave?",
  },
};

let currentView = "pulso";
let compareMode = "dod"; // "dod" (Hoy vs. Ayer) | "wow" (7d vs. 7d ant.)
let charts = [];
let refreshTimer = null;
let rtChannel = null;
let rtDebounce = null;
let isAutoRefresh = false;
let isFetching = false;
let rtConnected = false;

// Formatting helpers
const fmtCLP = (n) =>
  new Intl.NumberFormat("es-CL", {
    style: "currency",
    currency: "CLP",
    maximumFractionDigits: 0,
  }).format(Math.round(n || 0));

const fmtNum = (n) => new Intl.NumberFormat("es-CL").format(Math.round(n || 0));
const fmtPct = (n, d = 1) => `${(n || 0).toFixed(d)}%`;
const fmtTime = (iso) => {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
};

function clearCharts() {
  charts.forEach((c) => {
    try { c.destroy(); } catch (_) {}
  });
  charts = [];
}

function getThemeColor(cssVar) {
  return getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim();
}

function setLiveState(state, label) {
  const pill = document.getElementById("livePill");
  const txt = document.getElementById("liveLabel");
  pill.className = "live-pill";
  if (state === "offline") pill.classList.add("offline");
  if (state === "loading") pill.classList.add("loading");
  txt.textContent = label;
}

function makeChart(canvas, config) {
  if (!canvas) return null;
  const textMuted = getThemeColor("--text-muted") || "#a1a1aa";
  const gridColor = getThemeColor("--border") || "rgba(255,255,255,0.08)";

  config.options = config.options || {};
  config.options.responsive = true;
  config.options.maintainAspectRatio = false;
  config.options.animation = isAutoRefresh ? false : { duration: 220 };
  if (config.type !== "doughnut" && config.type !== "pie") {
    config.options.scales = config.options.scales || {};
    if (config.options.scales.x !== false) {
      config.options.scales.x = {
        grid: { display: false },
        ticks: { color: textMuted, font: { size: 11 } },
        ...(config.options.scales.x || {}),
      };
    }
    if (config.options.scales.y !== false) {
      config.options.scales.y = {
        grid: { color: gridColor },
        ticks: { color: textMuted, font: { size: 11 } },
        ...(config.options.scales.y || {}),
      };
    }
  }
  config.options.plugins = config.options.plugins || {};
  config.options.plugins.legend = {
    labels: { color: textMuted, font: { size: 11 }, boxWidth: 10 },
    ...(config.options.plugins.legend || {}),
  };

  const c = new Chart(canvas, config);
  charts.push(c);
  return c;
}

function makeSparkline(id, values, colorVar = "--accent") {
  const canvas = document.getElementById(id);
  if (!canvas || !values.length) return;
  const color = getThemeColor(colorVar) || "#14b8a6";
  const c = new Chart(canvas, {
    type: "line",
    data: {
      labels: values.map((_, i) => i),
      datasets: [
        {
          data: values,
          borderColor: color,
          borderWidth: 2,
          pointRadius: 0,
          tension: 0.35,
          fill: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: isAutoRefresh ? false : { duration: 180 },
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: { x: { display: false }, y: { display: false } },
    },
  });
  charts.push(c);
  return c;
}

function badgeHTML(type, icon, text) {
  return `<span class="badge badge-${type}"><i data-lucide="${icon}" style="width:12px;height:12px;"></i>${text}</span>`;
}

let pulsoMounted = false;
let pulsoCharts = { flow: null, sp: [] };
let lastPulsoKPI = {};
let lastOrderIds = new Set();

function flashValueIfChanged(el, key, newVal, formatted) {
  if (!el) return;
  const prev = lastPulsoKPI[key];
  el.textContent = formatted;
  if (prev !== undefined && prev !== newVal) {
    const cls = newVal > prev ? "tick-up" : "tick-down";
    el.classList.remove("tick-up", "tick-down");
    void el.offsetWidth; // trigger reflow smoothly for subtle single pulse
    el.classList.add(cls);
  }
  lastPulsoKPI[key] = newVal;
}

function setHTMLIfChanged(el, html) {
  if (el && el.dataset.lastHtml !== html) {
    el.innerHTML = html;
    el.dataset.lastHtml = html;
    return true;
  }
  return false;
}

// ---------- VIEW 1: PULSO EN VIVO (Zero-Flicker Calm Real-Time) ----------
async function renderPulso(container, isPatch = false) {
  const data = await API.getPulsoData();
  const v = data.ventas;

  const totalRev = v.reduce((s, r) => s + Number(r.total || 0), 0);
  const aov = v.length ? totalRev / v.length : 0;
  const newRate = v.length ? (v.filter((r) => r.nuevo_cliente).length / v.length) * 100 : 0;

  const aprobados = data.pagos.filter((p) => p.resultado === "aprobado" || p.resultado === "approved").length;
  const tasaAprob = data.pagos.length ? (aprobados / data.pagos.length) * 100 : 0;

  const aTiempo = data.despachos.filter((d) => d.a_tiempo === true).length;
  const slaPct = data.despachos.length ? (aTiempo / data.despachos.length) * 100 : 0;

  const cmp = computePeriodCompare(data.embudo, compareMode);
  const cmpRevBadge = deltaBadge(cmp.curr.ingresos, cmp.prev.ingresos, cmp.label);
  const cmpBuyBadge = deltaBadge(cmp.curr.compras, cmp.prev.compras, cmp.label);
  const cmpTitleRev = compareMode === "wow" ? "Ingresos (últ. 7d)" : "Ingresos (hoy, parcial)";
  const cmpTitleBuy = compareMode === "wow" ? "Pedidos (últ. 7d)" : "Pedidos (hoy, parcial)";
  const cmpNote = compareMode === "wow" ? "vs. 7d previos" : "día en curso vs. completo";

  // Group recent ventas into 12 buckets for streaming chart
  const sortedV = [...v].reverse();
  const bucketSize = Math.max(1, Math.floor(sortedV.length / 12));
  const labels = [];
  const revSeries = [];
  const countSeries = [];
  for (let i = 0; i < sortedV.length; i += bucketSize) {
    const slice = sortedV.slice(i, i + bucketSize);
    labels.push(fmtTime(slice[slice.length - 1].ocurrido_en).slice(0, 5));
    revSeries.push(slice.reduce((s, r) => s + Number(r.total || 0), 0));
    countSeries.push(slice.length);
  }

  // Build alerts from live data
  const alerts = [];
  const agotados = data.stockBajo.filter((s) => s.agotado).slice(0, 3);
  if (agotados.length) {
    alerts.push({
      level: "crit",
      icon: "package-x",
      title: `${agotados.length} SKUs agotados recientemente`,
      desc: agotados.map((a) => `${a.slug} (${a.familia})`).join(", "),
    });
  }
  const rechazados = data.pagos.filter((p) => p.resultado !== "aprobado" && p.resultado !== "approved");
  if (tasaAprob < 90) {
    alerts.push({
      level: "warn",
      icon: "credit-card",
      title: `Tasa de aprobación en ${fmtPct(tasaAprob)}`,
      desc: `${rechazados.length} rechazos en los últimos ${data.pagos.length} intentos.`,
    });
  } else {
    alerts.push({
      level: "ok",
      icon: "check-circle-2",
      title: `Pagos saludables (${fmtPct(tasaAprob)})`,
      desc: "Sin picos anómalos de rechazo en la ventana reciente.",
    });
  }
  if (slaPct < 92) {
    alerts.push({
      level: "warn",
      icon: "clock-alert",
      title: `SLA de despacho bajo meta (${fmtPct(slaPct)})`,
      desc: "Revisar pestaña Logística y Stock para ver transportistas afectados.",
    });
  } else {
    alerts.push({
      level: "ok",
      icon: "truck",
      title: `Despachos a tiempo en ${fmtPct(slaPct)}`,
      desc: "Cumplimiento logístico dentro de rango esperado.",
    });
  }

  // Mount DOM skeleton & Chart.js instances ONLY ONCE
  if (!isPatch || !pulsoMounted || !document.getElementById("chPulsoFlow")) {
    lastPulsoKPI = {};
    lastOrderIds = new Set(v.slice(0, 10).map((r) => String(r.order_id || r.id)));
    pulsoCharts = { flow: null, sp: [] };

    container.innerHTML = `
      <div class="kpi-row">
        <div class="kpi-card">
          <div class="kpi-label"><span id="pTitleRev">${cmpTitleRev}</span><i data-lucide="dollar-sign" style="width:14px;height:14px;"></i></div>
          <div class="kpi-value" id="pValRev">—</div>
          <div class="kpi-delta-row"><span id="pBadgeRev"></span><span class="card-sub" id="pNoteRev">${cmpNote}</span></div>
          <div class="sparkline-wrap"><canvas id="sp1"></canvas></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label"><span id="pTitleBuy">${cmpTitleBuy}</span><i data-lucide="shopping-bag" style="width:14px;height:14px;"></i></div>
          <div class="kpi-value" id="pValBuy">—</div>
          <div class="kpi-delta-row"><span id="pBadgeBuy"></span><span class="card-sub" id="pNoteBuy"></span></div>
          <div class="sparkline-wrap"><canvas id="sp2"></canvas></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label"><span>Ticket Promedio (AOV)</span><i data-lucide="receipt" style="width:14px;height:14px;"></i></div>
          <div class="kpi-value" id="pValAov">—</div>
          <div class="kpi-delta-row"><span id="pBadgeAov"></span><span class="card-sub">Ventana actual</span></div>
          <div class="sparkline-wrap"><canvas id="sp3"></canvas></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label"><span>Aprobación de Pagos</span><i data-lucide="shield-check" style="width:14px;height:14px;"></i></div>
          <div class="kpi-value" id="pValPay">—</div>
          <div class="kpi-delta-row"><span id="pBadgePay"></span><span class="card-sub" id="pNotePay"></span></div>
          <div class="sparkline-wrap"><canvas id="sp4"></canvas></div>
        </div>

        <div class="kpi-card">
          <div class="kpi-label"><span>Despachos a Tiempo</span><i data-lucide="truck" style="width:14px;height:14px;"></i></div>
          <div class="kpi-value" id="pValSla">—</div>
          <div class="kpi-delta-row"><span id="pBadgeSla"></span><span class="card-sub" id="pNoteSla"></span></div>
          <div class="sparkline-wrap"><canvas id="sp5"></canvas></div>
        </div>
      </div>

      <div class="grid-2-1">
        <div class="card">
          <div class="card-head">
            <div class="card-title"><i data-lucide="activity"></i>Flujo de Ingresos y Pedidos (Ventana Reciente)</div>
            <span class="card-sub">Calm Real-Time · Actualización sin parpadeo</span>
          </div>
          <div class="chart-box"><canvas id="chPulsoFlow"></canvas></div>
        </div>

        <div class="card">
          <div class="card-head">
            <div class="card-title"><i data-lucide="bell-ring"></i>Alertas y Anomalías en Vivo</div>
            <span class="card-sub">Detección automática</span>
          </div>
          <div class="alert-list" id="pAlertList"></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <div class="card-title"><i data-lucide="list"></i>Últimos Pedidos en Tiempo Real</div>
          <span class="card-sub">Las órdenes nuevas se destacan suavemente</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Hora</th>
                <th>Orden</th>
                <th>Región</th>
                <th>Canal / Disp.</th>
                <th>Fuente</th>
                <th>Medio Pago</th>
                <th>Estado</th>
                <th class="text-right">Total</th>
              </tr>
            </thead>
            <tbody id="pOrdersBody"></tbody>
          </table>
        </div>
      </div>
    `;

    pulsoCharts.sp = [
      makeSparkline("sp1", revSeries, "--accent"),
      makeSparkline("sp2", countSeries, "--accent-2"),
      makeSparkline("sp3", revSeries.map((r, i) => (countSeries[i] ? r / countSeries[i] : 0)), "--ok"),
      makeSparkline("sp4", [90, 88, 92, 91, tasaAprob], tasaAprob >= 88 ? "--ok" : "--warn"),
      makeSparkline("sp5", [94, 92, 93, 91, slaPct], slaPct >= 90 ? "--ok" : "--warn"),
    ];

    pulsoCharts.flow = makeChart(document.getElementById("chPulsoFlow"), {
      type: "line",
      data: {
        labels,
        datasets: [
          {
            label: "Ingresos (CLP)",
            data: revSeries,
            borderColor: getThemeColor("--accent"),
            backgroundColor: "rgba(20, 184, 166, 0.12)",
            fill: true,
            tension: 0.35,
            yAxisID: "y",
          },
          {
            label: "Pedidos",
            data: countSeries,
            borderColor: getThemeColor("--accent-2"),
            borderDash: [4, 4],
            tension: 0.35,
            yAxisID: "y1",
          },
        ],
      },
      options: {
        scales: {
          y: { position: "left" },
          y1: { position: "right", grid: { display: false } },
        },
      },
    });

    pulsoMounted = true;
  }

  // SURGICAL IN-PLACE PATCH (Zero DOM destruction, Zero chart recreate, Zero flicker!)
  const tRev = document.getElementById("pTitleRev");
  const tBuy = document.getElementById("pTitleBuy");
  if (tRev) tRev.textContent = cmpTitleRev;
  if (tBuy) tBuy.textContent = cmpTitleBuy;
  const nRev = document.getElementById("pNoteRev");
  const nBuy = document.getElementById("pNoteBuy");
  if (nRev) nRev.textContent = cmpNote;
  if (nBuy) nBuy.textContent = `${fmtNum(data.ventasTotal)} hist.`;
  const nPay = document.getElementById("pNotePay");
  const nSla = document.getElementById("pNoteSla");
  if (nPay) nPay.textContent = `${data.pagos.length} intentos`;
  if (nSla) nSla.textContent = `${data.despachos.length} envíos`;

  flashValueIfChanged(document.getElementById("pValRev"), "rev", cmp.curr.ingresos, fmtCLP(cmp.curr.ingresos));
  flashValueIfChanged(document.getElementById("pValBuy"), "buy", cmp.curr.compras, fmtNum(cmp.curr.compras));
  flashValueIfChanged(document.getElementById("pValAov"), "aov", Math.round(aov), fmtCLP(aov));
  flashValueIfChanged(document.getElementById("pValPay"), "pay", Number(tasaAprob.toFixed(1)), fmtPct(tasaAprob));
  flashValueIfChanged(document.getElementById("pValSla"), "sla", Number(slaPct.toFixed(1)), fmtPct(slaPct));

  let iconsDirty = false;
  if (setHTMLIfChanged(document.getElementById("pBadgeRev"), cmpRevBadge)) iconsDirty = true;
  if (setHTMLIfChanged(document.getElementById("pBadgeBuy"), cmpBuyBadge)) iconsDirty = true;
  if (setHTMLIfChanged(document.getElementById("pBadgeAov"), badgeHTML("ok", "users", `${fmtPct(newRate)} nuevos`))) iconsDirty = true;
  if (setHTMLIfChanged(document.getElementById("pBadgePay"), badgeHTML(tasaAprob >= 88 ? "ok" : "warn", tasaAprob >= 88 ? "check" : "alert-triangle", tasaAprob >= 88 ? "Saludable" : "Revisar"))) iconsDirty = true;
  if (setHTMLIfChanged(document.getElementById("pBadgeSla"), badgeHTML(slaPct >= 90 ? "ok" : "warn", slaPct >= 90 ? "check" : "alert-triangle", slaPct >= 90 ? "En SLA" : "Bajo meta"))) iconsDirty = true;

  const alertHtml = alerts
    .map(
      (a) => `
      <div class="alert-item ${a.level}">
        <div class="alert-icon"><i data-lucide="${a.icon}"></i></div>
        <div>
          <div class="alert-title">${a.title}</div>
          <div class="alert-desc">${a.desc}</div>
        </div>
      </div>`
    )
    .join("");
  if (setHTMLIfChanged(document.getElementById("pAlertList"), alertHtml)) iconsDirty = true;

  const top10 = v.slice(0, 10);
  const currentIds = new Set(top10.map((r) => String(r.order_id || r.id)));
  const ordersHtml = top10
    .map((r) => {
      const id = String(r.order_id || r.id);
      const isNew = isPatch && !lastOrderIds.has(id);
      return `
        <tr class="${isNew ? "row-new" : ""}">
          <td class="mono">${fmtTime(r.ocurrido_en)}</td>
          <td class="mono">${id}</td>
          <td>${r.region || "—"}</td>
          <td>${r.canal || "—"} / ${r.dispositivo || "—"}</td>
          <td>${r.fuente || "—"}</td>
          <td>${r.medio_pago || "—"}</td>
          <td>${badgeHTML(r.estado === "cancelled" ? "crit" : "ok", r.estado === "cancelled" ? "x-circle" : "check-circle-2", r.estado || "ok")}</td>
          <td class="text-right mono">${fmtCLP(r.total)}</td>
        </tr>`;
    })
    .join("");
  if (setHTMLIfChanged(document.getElementById("pOrdersBody"), ordersHtml)) iconsDirty = true;
  lastOrderIds = currentIds;

  // Update charts smoothly in-place with NO animation flicker
  if (pulsoCharts.flow) {
    pulsoCharts.flow.data.labels = labels;
    pulsoCharts.flow.data.datasets[0].data = revSeries;
    pulsoCharts.flow.data.datasets[1].data = countSeries;
    pulsoCharts.flow.update("none");
  }
  const spDatasets = [
    revSeries,
    countSeries,
    revSeries.map((r, i) => (countSeries[i] ? r / countSeries[i] : 0)),
    [90, 88, 92, 91, tasaAprob],
    [94, 92, 93, 91, slaPct],
  ];
  pulsoCharts.sp.forEach((sp, i) => {
    if (sp && spDatasets[i]) {
      sp.data.labels = spDatasets[i].map((_, idx) => idx);
      sp.data.datasets[0].data = spDatasets[i];
      sp.update("none");
    }
  });

  if (iconsDirty && window.lucide) lucide.createIcons();
}

// ---------- VIEW 2: EMBUDO, CARRITOS Y PAGOS ----------
async function renderEmbudo(container) {
  const { embudo, pagos, busquedas, carritos } = await API.getEmbudoData();

  const totSes = embudo.reduce((s, r) => s + (r.sesiones || 0), 0);
  const totVie = embudo.reduce((s, r) => s + (r.vieron_producto || 0), 0);
  const totBag = embudo.reduce((s, r) => s + (r.agregaron_bolsa || 0), 0);
  const totPay = embudo.reduce((s, r) => s + (r.iniciaron_pago || 0), 0);
  const totBuy = embudo.reduce((s, r) => s + (r.compras || 0), 0);
  const cr = totSes ? (totBuy / totSes) * 100 : 0;

  const abandonos = carritos.filter((c) => c.estado !== "convertido" && c.estado !== "converted").length;
  const abanPct = carritos.length ? (abandonos / carritos.length) * 100 : 0;

  // Rechazos por motivo
  const rejectMap = {};
  pagos.forEach((p) => {
    if (p.resultado !== "aprobado" && p.resultado !== "approved") {
      const m = p.motivo_rechazo || "Desconocido";
      rejectMap[m] = (rejectMap[m] || 0) + 1;
    }
  });
  const rejectEntries = Object.entries(rejectMap).sort((a, b) => b[1] - a[1]).slice(0, 6);

  // Busquedas sin compra
  const busqNoBuy = [...busquedas]
    .sort((a, b) => (b.busquedas - b.compras) - (a.busquedas - a.compras))
    .slice(0, 8);

  container.innerHTML = `
    <div class="kpi-row">
      <div class="kpi-card">
        <div class="kpi-label"><span>Sesiones</span></div>
        <div class="kpi-value">${fmtNum(totSes)}</div>
        <div class="kpi-delta-row">${badgeHTML("neutral", "users", "Embudo")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Vieron Producto</span></div>
        <div class="kpi-value">${fmtPct(totSes ? (totVie / totSes) * 100 : 0)}</div>
        <div class="kpi-delta-row"><span class="card-sub">${fmtNum(totVie)} sesiones</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Agregaron a Bolsa</span></div>
        <div class="kpi-value">${fmtPct(totSes ? (totBag / totSes) * 100 : 0)}</div>
        <div class="kpi-delta-row"><span class="card-sub">${fmtNum(totBag)} sesiones</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Tasa de Conversión</span></div>
        <div class="kpi-value">${fmtPct(cr, 2)}</div>
        <div class="kpi-delta-row">${badgeHTML(cr >= 2 ? "ok" : "warn", "target", `${fmtNum(totBuy)} compras`)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Abandono Carritos</span></div>
        <div class="kpi-value">${fmtPct(abanPct)}</div>
        <div class="kpi-delta-row">${badgeHTML(abanPct < 75 ? "ok" : "warn", "shopping-cart", `${abandonos}/${carritos.length}`)}</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-head">
          <div class="card-title"><i data-lucide="filter"></i>Embudo de Conversión Acumulado</div>
        </div>
        <div class="chart-box"><canvas id="chFunnel"></canvas></div>
      </div>
      <div class="card">
        <div class="card-head">
          <div class="card-title"><i data-lucide="credit-card"></i>Principales Motivos de Rechazo (Pagos)</div>
        </div>
        <div class="chart-box"><canvas id="chRejects"></canvas></div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div class="card-title"><i data-lucide="search-x"></i>Búsquedas con Mayor Fuga (Búsquedas vs. Compras)</div>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr><th>Término</th><th class="text-right">Búsquedas</th><th class="text-right">Con Resultados</th><th class="text-right">Clics</th><th class="text-right">Compras</th></tr>
          </thead>
          <tbody>
            ${busqNoBuy
              .map(
                (b) => `
              <tr>
                <td><strong>${b.termino}</strong></td>
                <td class="text-right mono">${fmtNum(b.busquedas)}</td>
                <td class="text-right mono">${fmtNum(b.con_resultados)}</td>
                <td class="text-right mono">${fmtNum(b.clics)}</td>
                <td class="text-right mono">${fmtNum(b.compras)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;

  makeChart(document.getElementById("chFunnel"), {
    type: "bar",
    data: {
      labels: ["Sesiones", "Vieron Producto", "Bolsa", "Inicio Pago", "Compras"],
      datasets: [
        {
          label: "Usuarios",
          data: [totSes, totVie, totBag, totPay, totBuy],
          backgroundColor: getThemeColor("--accent"),
          borderRadius: 6,
        },
      ],
    },
  });

  makeChart(document.getElementById("chRejects"), {
    type: "bar",
    data: {
      labels: rejectEntries.map((e) => e[0]),
      datasets: [
        {
          label: "Rechazos",
          data: rejectEntries.map((e) => e[1]),
          backgroundColor: getThemeColor("--crit"),
          borderRadius: 6,
        },
      ],
    },
    options: { indexAxis: "y" },
  });
}

// ---------- VIEW 3: RENTABILIDAD, MARKETING E IA ----------
async function renderRentabilidad(container) {
  const { marketing, correos, visibilidadIA, costos, productos } = await API.getRentabilidadData();

  const invTotal = marketing.reduce((s, r) => s + Number(r.inversion || 0), 0);
  const clicsTotal = marketing.reduce((s, r) => s + Number(r.clics || 0), 0);
  const revCorreo = correos.reduce((s, r) => s + Number(r.ingresos || 0), 0);
  const avgMargin = (() => {
    const mapC = {};
    costos.forEach((c) => (mapC[c.slug] = Number(c.costo_unitario || 0)));
    let sumM = 0, cnt = 0;
    productos.forEach((p) => {
      if (mapC[p.slug] && p.price > 0) {
        sumM += ((p.price - mapC[p.slug]) / p.price) * 100;
        cnt++;
      }
    });
    return cnt ? sumM / cnt : 0;
  })();

  const mencionPct = visibilidadIA.length
    ? (visibilidadIA.filter((v) => v.mencionada).length / visibilidadIA.length) * 100
    : 0;
  const citadaPct = visibilidadIA.length
    ? (visibilidadIA.filter((v) => v.citada).length / visibilidadIA.length) * 100
    : 0;

  // Marketing by canal
  const canalInv = {};
  marketing.forEach((m) => (canalInv[m.canal] = (canalInv[m.canal] || 0) + Number(m.inversion || 0)));
  const canalEntries = Object.entries(canalInv).sort((a, b) => b[1] - a[1]);

  // IA por asistente
  const aiMap = {};
  visibilidadIA.forEach((v) => {
    aiMap[v.asistente] = aiMap[v.asistente] || { tot: 0, menc: 0 };
    aiMap[v.asistente].tot++;
    if (v.mencionada) aiMap[v.asistente].menc++;
  });
  const aiEntries = Object.entries(aiMap);

  container.innerHTML = `
    <div class="kpi-row">
      <div class="kpi-card">
        <div class="kpi-label"><span>Inversión Marketing</span></div>
        <div class="kpi-value">${fmtCLP(invTotal)}</div>
        <div class="kpi-delta-row"><span class="card-sub">${fmtNum(clicsTotal)} clics</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Ingresos Email Mkt</span></div>
        <div class="kpi-value">${fmtCLP(revCorreo)}</div>
        <div class="kpi-delta-row">${badgeHTML("ok", "mail", `${correos.length} campañas`)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Margen Bruto Prom.</span></div>
        <div class="kpi-value">${fmtPct(avgMargin)}</div>
        <div class="kpi-delta-row">${badgeHTML(avgMargin >= 45 ? "ok" : "warn", "percent", "Catálogo")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Mención en IA (GEO)</span></div>
        <div class="kpi-value">${fmtPct(mencionPct)}</div>
        <div class="kpi-delta-row">${badgeHTML("neutral", "sparkles", `${visibilidadIA.length} consultas`)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Citada como Fuente IA</span></div>
        <div class="kpi-value">${fmtPct(citadaPct)}</div>
        <div class="kpi-delta-row">${badgeHTML("ok", "link", "Autoridad")}</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-head">
          <div class="card-title"><i data-lucide="bar-chart-3"></i>Inversión Marketing por Canal (CLP)</div>
        </div>
        <div class="chart-box"><canvas id="chMktCanal"></canvas></div>
      </div>
      <div class="card">
        <div class="card-head">
          <div class="card-title"><i data-lucide="sparkles"></i>Tasa de Mención por Asistente IA</div>
        </div>
        <div class="chart-box"><canvas id="chAI"></canvas></div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div class="card-title"><i data-lucide="mail"></i>Top Campañas de Correo</div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Campaña</th><th>Segmento</th><th class="text-right">Enviados</th><th class="text-right">Apertura</th><th class="text-right">Compras</th><th class="text-right">Ingresos</th></tr></thead>
          <tbody>
            ${[...correos]
              .sort((a, b) => Number(b.ingresos || 0) - Number(a.ingresos || 0))
              .slice(0, 8)
              .map(
                (c) => `
              <tr>
                <td><strong>${c.nombre}</strong></td>
                <td>${c.segmento || "—"}</td>
                <td class="text-right mono">${fmtNum(c.enviados)}</td>
                <td class="text-right mono">${fmtPct(c.entregados ? (c.aperturas / c.entregados) * 100 : 0)}</td>
                <td class="text-right mono">${fmtNum(c.compras)}</td>
                <td class="text-right mono">${fmtCLP(c.ingresos)}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;

  makeChart(document.getElementById("chMktCanal"), {
    type: "bar",
    data: {
      labels: canalEntries.map((e) => e[0]),
      datasets: [{ label: "Inversión CLP", data: canalEntries.map((e) => e[1]), backgroundColor: getThemeColor("--accent"), borderRadius: 6 }],
    },
  });

  makeChart(document.getElementById("chAI"), {
    type: "bar",
    data: {
      labels: aiEntries.map((e) => e[0]),
      datasets: [
        {
          label: "% Mencionada",
          data: aiEntries.map((e) => (e[1].tot ? (e[1].menc / e[1].tot) * 100 : 0)),
          backgroundColor: getThemeColor("--accent-2"),
          borderRadius: 6,
        },
      ],
    },
  });
}

// ---------- VIEW 4: LOGÍSTICA, INVENTARIO Y DEVOLUCIONES ----------
async function renderOperacion(container) {
  const { despachos, inventario, devoluciones, productos } = await API.getOperacionData();

  const aTiempoPct = despachos.length
    ? (despachos.filter((d) => d.a_tiempo).length / despachos.length) * 100
    : 0;
  const agotadosCnt = inventario.filter((i) => i.agotado).length;
  const lowStockProds = productos.filter((p) => p.low_stock);
  const totReemb = devoluciones.reduce((s, d) => s + Number(d.monto_reembolso || 0), 0);

  // SLA por transportista
  const transMap = {};
  despachos.forEach((d) => {
    const t = d.transportista || "Otro";
    transMap[t] = transMap[t] || { tot: 0, ok: 0 };
    transMap[t].tot++;
    if (d.a_tiempo) transMap[t].ok++;
  });
  const transEntries = Object.entries(transMap);

  // Motivos devolución
  const motMap = {};
  devoluciones.forEach((d) => {
    const m = d.motivo || "Otro";
    motMap[m] = (motMap[m] || 0) + 1;
  });
  const motEntries = Object.entries(motMap).sort((a, b) => b[1] - a[1]);

  container.innerHTML = `
    <div class="kpi-row">
      <div class="kpi-card">
        <div class="kpi-label"><span>SLA Despacho Global</span></div>
        <div class="kpi-value">${fmtPct(aTiempoPct)}</div>
        <div class="kpi-delta-row">${badgeHTML(aTiempoPct >= 90 ? "ok" : "warn", "truck", `${despachos.length} envíos`)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>SKUs Agotados (reciente)</span></div>
        <div class="kpi-value">${fmtNum(agotadosCnt)}</div>
        <div class="kpi-delta-row">${badgeHTML(agotadosCnt === 0 ? "ok" : "crit", "package-x", agotadosCnt === 0 ? "Sin quiebre" : "Atención")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Productos Bajo Stock</span></div>
        <div class="kpi-value">${fmtNum(lowStockProds.length)}</div>
        <div class="kpi-delta-row">${badgeHTML(lowStockProds.length < 5 ? "ok" : "warn", "alert-triangle", "Catálogo")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Devoluciones (muestra)</span></div>
        <div class="kpi-value">${fmtNum(devoluciones.length)}</div>
        <div class="kpi-delta-row"><span class="card-sub">Últ. 300 registros</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Monto Reembolsos</span></div>
        <div class="kpi-value">${fmtCLP(totReemb)}</div>
        <div class="kpi-delta-row">${badgeHTML("warn", "rotate-ccw", "Muestra reciente")}</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-head">
          <div class="card-title"><i data-lucide="truck"></i>% Entregas a Tiempo por Transportista</div>
        </div>
        <div class="chart-box"><canvas id="chSLA"></canvas></div>
      </div>
      <div class="card">
        <div class="card-head">
          <div class="card-title"><i data-lucide="rotate-ccw"></i>Principales Motivos de Devolución</div>
        </div>
        <div class="chart-box"><canvas id="chDevMotivo"></canvas></div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div class="card-title"><i data-lucide="package"></i>SKUs con Bajo Stock / Riesgo de Quiebre</div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>SKU / Slug</th><th>Nombre</th><th>Familia</th><th class="text-right">Stock Actual</th><th>Estado</th></tr></thead>
          <tbody>
            ${lowStockProds.length
              ? lowStockProds.slice(0, 10).map(
                  (p) => `
                <tr>
                  <td class="mono">${p.slug}</td>
                  <td>${p.name}</td>
                  <td>${p.family}</td>
                  <td class="text-right mono">${fmtNum(p.stock)}</td>
                  <td>${badgeHTML(p.stock === 0 ? "crit" : "warn", "alert-triangle", p.stock === 0 ? "Agotado" : "Bajo stock")}</td>
                </tr>`
                ).join("")
              : `<tr><td colspan="5" class="card-sub">No hay productos marcados con bajo stock en este momento.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>
  `;

  makeChart(document.getElementById("chSLA"), {
    type: "bar",
    data: {
      labels: transEntries.map((e) => e[0]),
      datasets: [
        {
          label: "% A tiempo",
          data: transEntries.map((e) => (e[1].tot ? (e[1].ok / e[1].tot) * 100 : 0)),
          backgroundColor: getThemeColor("--ok"),
          borderRadius: 6,
        },
      ],
    },
    options: { scales: { y: { max: 100 } } },
  });

  makeChart(document.getElementById("chDevMotivo"), {
    type: "bar",
    data: {
      labels: motEntries.map((e) => e[0]),
      datasets: [{ label: "Devoluciones", data: motEntries.map((e) => e[1]), backgroundColor: getThemeColor("--warn"), borderRadius: 6 }],
    },
    options: { indexAxis: "y" },
  });
}

// ---------- VIEW 5: CLIENTES, MASCOTAS Y VOZ ----------
async function renderClientes(container) {
  const { resumen, mascotas, atencion, resenas } = await API.getClientesData();

  const avgTicket = resumen.length
    ? resumen.reduce((s, r) => s + Number(r.ticket_promedio || 0), 0) / resumen.length
    : 0;
  const csatVals = atencion.filter((a) => a.csat != null).map((a) => Number(a.csat));
  const avgCsat = csatVals.length ? csatVals.reduce((a, b) => a + b, 0) / csatVals.length : 0;
  const avgResp = atencion.length
    ? atencion.reduce((s, a) => s + Number(a.primera_respuesta_seg || 0), 0) / atencion.length
    : 0;
  const avgStars = resenas.length
    ? resenas.reduce((s, r) => s + Number(r.calificacion || 0), 0) / resenas.length
    : 0;

  // Segmentos
  const segMap = {};
  resumen.forEach((r) => (segMap[r.segmento || "Otro"] = (segMap[r.segmento || "Otro"] || 0) + 1));
  const segEntries = Object.entries(segMap).sort((a, b) => b[1] - a[1]);

  // Mascotas especie
  const espMap = {};
  mascotas.forEach((m) => (espMap[m.especie || "Otro"] = (espMap[m.especie || "Otro"] || 0) + 1));
  const espEntries = Object.entries(espMap).sort((a, b) => b[1] - a[1]);

  container.innerHTML = `
    <div class="pets-banner">
      <img src="assets/pets-banner.jpg" alt="Mascotas L'Animalier" />
      <div class="pets-banner-overlay">
        <div class="pets-banner-title">Comunidad L'Animalier</div>
        <div class="pets-banner-sub">${fmtNum(mascotas.length)} mascotas en muestra · Ticket promedio ${fmtCLP(avgTicket)} · Satisfacción ${avgStars.toFixed(2)} ★</div>
      </div>
    </div>

    <div class="kpi-row">
      <div class="kpi-card">
        <div class="kpi-label"><span>Ticket Prom. Cliente</span></div>
        <div class="kpi-value">${fmtCLP(avgTicket)}</div>
        <div class="kpi-delta-row"><span class="card-sub">Muestra 500 clientes</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>CSAT Atención</span></div>
        <div class="kpi-value">${avgCsat.toFixed(2)} / 5</div>
        <div class="kpi-delta-row">${badgeHTML(avgCsat >= 4 ? "ok" : "warn", "smile", "Satisfacción")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>1ª Respuesta Prom.</span></div>
        <div class="kpi-value">${Math.round(avgResp)}s</div>
        <div class="kpi-delta-row"><span class="card-sub">${atencion.length} tickets</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Calificación Reseñas</span></div>
        <div class="kpi-value">${avgStars.toFixed(2)} ★</div>
        <div class="kpi-delta-row">${badgeHTML(avgStars >= 4.2 ? "ok" : "warn", "star", `${resenas.length} recientes`)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Mascotas en Muestra</span></div>
        <div class="kpi-value">${fmtNum(mascotas.length)}</div>
        <div class="kpi-delta-row"><span class="card-sub">${espEntries.map((e) => e[0]).slice(0, 2).join(", ")}</span></div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-head">
          <div class="card-title"><i data-lucide="users"></i>Segmentos de Clientes (RFM)</div>
        </div>
        <div class="chart-box"><canvas id="chSeg"></canvas></div>
      </div>
      <div class="card">
        <div class="card-head">
          <div class="card-title"><i data-lucide="paw-print"></i>Distribución por Especie de Mascota</div>
        </div>
        <div class="chart-box"><canvas id="chMasc"></canvas></div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div class="card-title"><i data-lucide="message-square"></i>Últimas Reseñas de Clientes</div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Producto</th><th>Calificación</th><th>Título</th><th>Comentario</th></tr></thead>
          <tbody>
            ${resenas
              .slice(0, 8)
              .map(
                (r) => `
              <tr>
                <td class="mono">${r.slug}</td>
                <td>${badgeHTML(r.calificacion >= 4 ? "ok" : r.calificacion === 3 ? "warn" : "crit", "star", `${r.calificacion} / 5`)}</td>
                <td><strong>${r.titulo || "—"}</strong></td>
                <td>${(r.comentario || "").slice(0, 90)}${(r.comentario || "").length > 90 ? "…" : ""}</td>
              </tr>`
              )
              .join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;

  makeChart(document.getElementById("chSeg"), {
    type: "bar",
    data: {
      labels: segEntries.map((e) => e[0]),
      datasets: [{ label: "Clientes", data: segEntries.map((e) => e[1]), backgroundColor: getThemeColor("--accent"), borderRadius: 6 }],
    },
  });

  makeChart(document.getElementById("chMasc"), {
    type: "doughnut",
    data: {
      labels: espEntries.map((e) => e[0]),
      datasets: [
        {
          data: espEntries.map((e) => e[1]),
          backgroundColor: [
            getThemeColor("--accent"),
            getThemeColor("--accent-2"),
            getThemeColor("--warn"),
            getThemeColor("--ok"),
            getThemeColor("--crit"),
          ],
          borderWidth: 0,
        },
      ],
    },
  });
}

function deltaBadge(curr, prev, labelSuffix = "") {
  if (!prev || prev <= 0) return badgeHTML("neutral", "minus", `Sin base ${labelSuffix}`);
  const pct = ((curr - prev) / prev) * 100;
  const up = pct >= 0;
  return badgeHTML(
    up ? "ok" : "crit",
    up ? "trending-up" : "trending-down",
    `${up ? "+" : ""}${pct.toFixed(1)}% ${labelSuffix}`
  );
}

// Compute real DoD / WoW comparison from daily embudo rows
function computePeriodCompare(embudoRows, mode) {
  const byDate = {};
  (embudoRows || []).forEach((r) => {
    const f = r.fecha;
    if (!f) return;
    if (!byDate[f]) byDate[f] = { ingresos: 0, compras: 0, sesiones: 0 };
    byDate[f].ingresos += Number(r.ingresos || 0);
    byDate[f].compras += Number(r.compras || 0);
    byDate[f].sesiones += Number(r.sesiones || 0);
  });
  const dates = Object.keys(byDate).sort();
  const sumRange = (arr) =>
    arr.reduce(
      (acc, d) => ({
        ingresos: acc.ingresos + byDate[d].ingresos,
        compras: acc.compras + byDate[d].compras,
        sesiones: acc.sesiones + byDate[d].sesiones,
      }),
      { ingresos: 0, compras: 0, sesiones: 0 }
    );

  if (mode === "wow" && dates.length >= 14) {
    const curr = sumRange(dates.slice(-7));
    const prev = sumRange(dates.slice(-14, -7));
    return { curr, prev, label: "vs. 7d ant." };
  }
  if (dates.length >= 2) {
    const curr = byDate[dates[dates.length - 1]];
    const prev = byDate[dates[dates.length - 2]];
    return { curr, prev, label: "vs. ayer" };
  }
  return { curr: { ingresos: 0, compras: 0, sesiones: 0 }, prev: { ingresos: 0, compras: 0, sesiones: 0 }, label: "" };
}

// ---------- VIEW 6: EVOLUCIÓN HISTÓRICA ----------
async function renderHistorico(container) {
  const { embudo, marketing, calendario } = await API.getHistoricoData();

  const daily = {};
  embudo.forEach((r) => {
    if (!daily[r.fecha]) daily[r.fecha] = { ingresos: 0, compras: 0, sesiones: 0, inversion: 0 };
    daily[r.fecha].ingresos += Number(r.ingresos || 0);
    daily[r.fecha].compras += Number(r.compras || 0);
    daily[r.fecha].sesiones += Number(r.sesiones || 0);
  });
  marketing.forEach((m) => {
    if (!daily[m.fecha]) daily[m.fecha] = { ingresos: 0, compras: 0, sesiones: 0, inversion: 0 };
    daily[m.fecha].inversion += Number(m.inversion || 0);
  });

  const dates = Object.keys(daily).sort();
  const sumDays = (arr) =>
    arr.reduce(
      (a, d) => ({
        ingresos: a.ingresos + daily[d].ingresos,
        compras: a.compras + daily[d].compras,
        sesiones: a.sesiones + daily[d].sesiones,
        inversion: a.inversion + daily[d].inversion,
      }),
      { ingresos: 0, compras: 0, sesiones: 0, inversion: 0 }
    );

  const curr30 = sumDays(dates.slice(-30));
  const prev30 = sumDays(dates.slice(-60, -30));
  const crCurr = curr30.sesiones ? (curr30.compras / curr30.sesiones) * 100 : 0;
  const crPrev = prev30.sesiones ? (prev30.compras / prev30.sesiones) * 100 : 0;
  const roasCurr = curr30.inversion ? curr30.ingresos / curr30.inversion : 0;
  const roasPrev = prev30.inversion ? prev30.ingresos / prev30.inversion : 0;

  const eventos = calendario
    .filter((c) => c.evento_comercial || c.feriado || c.fin_de_mes)
    .filter((c) => daily[c.fecha])
    .slice(-12)
    .reverse();

  container.innerHTML = `
    <div class="kpi-row">
      <div class="kpi-card">
        <div class="kpi-label"><span>Ingresos (últ. 30d)</span></div>
        <div class="kpi-value">${fmtCLP(curr30.ingresos)}</div>
        <div class="kpi-delta-row">${deltaBadge(curr30.ingresos, prev30.ingresos, "vs. 30d ant.")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Compras (últ. 30d)</span></div>
        <div class="kpi-value">${fmtNum(curr30.compras)}</div>
        <div class="kpi-delta-row">${deltaBadge(curr30.compras, prev30.compras, "vs. 30d ant.")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Conversión (últ. 30d)</span></div>
        <div class="kpi-value">${fmtPct(crCurr, 2)}</div>
        <div class="kpi-delta-row">${deltaBadge(crCurr, crPrev, "vs. 30d ant.")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Inversión Mkt (30d)</span></div>
        <div class="kpi-value">${fmtCLP(curr30.inversion)}</div>
        <div class="kpi-delta-row">${deltaBadge(curr30.inversion, prev30.inversion, "vs. 30d ant.")}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>Blended ROAS (30d)</span></div>
        <div class="kpi-value">${roasCurr.toFixed(2)}x</div>
        <div class="kpi-delta-row">${deltaBadge(roasCurr, roasPrev, "vs. 30d ant.")}</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-head">
          <div class="card-title"><i data-lucide="trending-up"></i>Evolución Diaria de Ingresos y Compras (${dates.length} días)</div>
        </div>
        <div class="chart-box"><canvas id="chHistRev"></canvas></div>
      </div>
      <div class="card">
        <div class="card-head">
          <div class="card-title"><i data-lucide="bar-chart-3"></i>Inversión Marketing vs. Ingresos Diarios</div>
        </div>
        <div class="chart-box"><canvas id="chHistMkt"></canvas></div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <div class="card-title"><i data-lucide="calendar-range"></i>Desempeño en Fechas Clave (Feriados, Eventos y Fin de Mes)</div>
      </div>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Fecha</th><th>Hito / Evento</th><th class="text-right">Sesiones</th><th class="text-right">Compras</th><th class="text-right">Ingresos</th></tr></thead>
          <tbody>
            ${eventos
              .map((ev) => {
                const d = daily[ev.fecha];
                const tags = [
                  ev.evento_comercial ? badgeHTML("ok", "sparkles", ev.evento_comercial) : "",
                  ev.feriado ? badgeHTML("warn", "calendar", "Feriado") : "",
                  ev.fin_de_mes ? badgeHTML("neutral", "wallet", "Fin de mes") : "",
                ].filter(Boolean).join(" ");
                return `
                  <tr>
                    <td class="mono">${ev.fecha}</td>
                    <td>${tags}</td>
                    <td class="text-right mono">${fmtNum(d.sesiones)}</td>
                    <td class="text-right mono">${fmtNum(d.compras)}</td>
                    <td class="text-right mono">${fmtCLP(d.ingresos)}</td>
                  </tr>`;
              })
              .join("")}
          </tbody>
        </table>
      </div>
    </div>
  `;

  const shortLabels = dates.map((d) => d.slice(5));
  makeChart(document.getElementById("chHistRev"), {
    type: "line",
    data: {
      labels: shortLabels,
      datasets: [
        {
          label: "Ingresos (CLP)",
          data: dates.map((d) => daily[d].ingresos),
          borderColor: getThemeColor("--accent"),
          backgroundColor: "rgba(20, 184, 166, 0.12)",
          fill: true,
          tension: 0.3,
          pointRadius: 0,
          yAxisID: "y",
        },
        {
          label: "Compras",
          data: dates.map((d) => daily[d].compras),
          borderColor: getThemeColor("--accent-2"),
          borderDash: [4, 4],
          tension: 0.3,
          pointRadius: 0,
          yAxisID: "y1",
        },
      ],
    },
    options: { scales: { y: { position: "left" }, y1: { position: "right", grid: { display: false } } } },
  });

  makeChart(document.getElementById("chHistMkt"), {
    type: "line",
    data: {
      labels: shortLabels,
      datasets: [
        {
          label: "Ingresos (CLP)",
          data: dates.map((d) => daily[d].ingresos),
          borderColor: getThemeColor("--ok"),
          tension: 0.3,
          pointRadius: 0,
          yAxisID: "y",
        },
        {
          label: "Inversión Mkt (CLP)",
          data: dates.map((d) => daily[d].inversion),
          borderColor: getThemeColor("--warn"),
          tension: 0.3,
          pointRadius: 0,
          yAxisID: "y1",
        },
      ],
    },
    options: { scales: { y: { position: "left" }, y1: { position: "right", grid: { display: false } } } },
  });
}

// ---------- ORCHESTRATOR ----------
async function loadCurrentView(isAuto = false) {
  // Never destroy/rebuild charts on auto-ticks for secondary tabs (zero flicker across all 6 tabs!)
  if (isAuto && currentView !== "pulso") {
    try {
      const sim = await API.getSimulacion().catch(() => null);
      if (sim) {
        document.getElementById("simChip").textContent = `Simulación: ritmo ${sim.ritmo}`;
      }
      document.getElementById("lastSync").textContent =
        `Sync: ${new Date().toLocaleTimeString("es-CL")}`;
    } catch (_) {}
    return;
  }

  if (isFetching) return;
  isFetching = true;
  isAutoRefresh = isAuto;
  const container = document.getElementById("viewContent");
  const prevScroll = window.scrollY;
  if (!isAuto) {
    setLiveState("loading", "Sincronizando...");
  }
  try {
    const isPatchPulso = isAuto && currentView === "pulso" && pulsoMounted;
    if (!isPatchPulso) {
      clearCharts();
      pulsoMounted = false;
    }

    const sim = await API.getSimulacion().catch(() => null);
    if (sim) {
      document.getElementById("simChip").textContent = `Simulación: ritmo ${sim.ritmo}`;
    }

    if (currentView === "pulso") await renderPulso(container, isPatchPulso);
    else if (currentView === "embudo") await renderEmbudo(container);
    else if (currentView === "rentabilidad") await renderRentabilidad(container);
    else if (currentView === "operacion") await renderOperacion(container);
    else if (currentView === "clientes") await renderClientes(container);
    else if (currentView === "historico") await renderHistorico(container);

    if (!isPatchPulso && window.lucide) lucide.createIcons();
    if (isAuto && !isPatchPulso) window.scrollTo({ top: prevScroll, behavior: "instant" });
    setLiveState("live", rtConnected ? "Realtime WS" : "En vivo");
    document.getElementById("lastSync").textContent =
      `Sync: ${new Date().toLocaleTimeString("es-CL")}`;
  } catch (err) {
    console.error(err);
    setLiveState("offline", "Reconectando...");
    if (!isAuto) {
      container.innerHTML = `
        <div class="alert-item crit">
          <div class="alert-icon"><i data-lucide="wifi-off"></i></div>
          <div>
            <div class="alert-title">No se pudo conectar a la BBDD en este intento</div>
            <div class="alert-desc">${err.message}. Reintentando automáticamente...</div>
          </div>
        </div>`;
      if (window.lucide) lucide.createIcons();
    }
  } finally {
    isFetching = false;
  }
}

function scheduleRealtimeRefresh() {
  if (rtDebounce) return;
  // Calm Real-Time: coalesce high-frequency DB bursts into a smooth 1.2s update
  rtDebounce = setTimeout(() => {
    rtDebounce = null;
    loadCurrentView(true);
  }, 1200);
}

function initRealtimeSubscription() {
  if (!supabaseClient) return;
  try {
    const tables = [
      "ventas",
      "pagos",
      "despachos",
      "devoluciones",
      "atencion_cliente",
      "resenas",
      "simulacion",
    ];
    let ch = supabaseClient.channel("lanimalier-realtime-all");
    tables.forEach((table) => {
      ch = ch.on(
        "postgres_changes",
        { event: "*", schema: "public", table },
        () => scheduleRealtimeRefresh()
      );
    });
    ch.subscribe((status) => {
      rtConnected = status === "SUBSCRIBED";
      const footer = document.getElementById("rtFooterLabel");
      if (rtConnected) {
        setLiveState("live", "Realtime WS");
        if (footer) footer.textContent = "WebSocket Realtime activo · Fallback 3s";
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        if (footer) footer.textContent = "Sincronización rápida cada 3s";
      }
    });
    rtChannel = ch;
  } catch (err) {
    console.warn("Realtime WS no disponible, usando polling 3s:", err);
  }
}

function switchView(view) {
  currentView = view;
  const meta = VIEW_META[view];
  document.getElementById("viewTitle").textContent = meta.title;
  document.getElementById("viewQuestion").textContent = meta.question;

  document.querySelectorAll(".nav-tab").forEach((btn) => {
    const active = btn.dataset.view === view;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  loadCurrentView();
}

// Init events
document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("navTabs").addEventListener("click", (e) => {
    const btn = e.target.closest(".nav-tab");
    if (btn && btn.dataset.view) switchView(btn.dataset.view);
  });

  document.getElementById("btnRefresh").addEventListener("click", () => loadCurrentView());

  document.getElementById("compareToggle").addEventListener("click", (e) => {
    const btn = e.target.closest(".cmp-btn");
    if (!btn || !btn.dataset.cmp) return;
    compareMode = btn.dataset.cmp;
    document.querySelectorAll(".cmp-btn").forEach((b) => b.classList.toggle("active", b.dataset.cmp === compareMode));
    loadCurrentView();
  });

  document.getElementById("btnDensity").addEventListener("click", () => {
    const html = document.documentElement;
    const next = html.getAttribute("data-density") === "compact" ? "comfortable" : "compact";
    html.setAttribute("data-density", next);
  });

  document.getElementById("btnTheme").addEventListener("click", () => {
    const html = document.documentElement;
    const next = html.getAttribute("data-theme") === "dark" ? "light" : "dark";
    html.setAttribute("data-theme", next);
    const icon = document.querySelector("#btnTheme i");
    if (icon) {
      icon.setAttribute("data-lucide", next === "dark" ? "sun" : "moon");
      if (window.lucide) lucide.createIcons();
    }
    pulsoMounted = false;
    loadCurrentView(false);
  });

  if (window.lucide) lucide.createIcons();
  loadCurrentView();

  // True low-latency Realtime via Supabase WebSocket + 3s fast fallback poll
  initRealtimeSubscription();
  refreshTimer = setInterval(() => loadCurrentView(true), 3000);
});
