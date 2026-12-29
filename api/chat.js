// Vercel Serverless Function — Nube AI Proxy with Direct Read-Only Supabase BBDD Access
// Reads live metrics from ALL tables directly from db.lanimalier.cl regardless of active tab.

const NVIDIA_ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions";
const MODELS = [
  "nvidia/nemotron-3.5-lightning-30b-a3b",
  "nvidia/nemotron-3.5-bolt-e4b",
];

const DB_URL = "https://db.lanimalier.cl/rest/v1";
const DB_KEY =
  process.env.SUPABASE_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxhbmltYWxpZXIiLCJyb2xlIjoiYW5vbiIsImlhdCI6MTc4Njc1NDcyMSwiZXhwIjoyMTAyMTE0NzIxfQ.17qeMGwPJ7KVKgiU__fYEk1UzGhqdLrBZtQ2cUeY1EU";

const fmtCLP = (n) => `$${Math.round(n || 0).toLocaleString("es-CL")}`;
const fmtPct = (n) => `${(n || 0).toFixed(1)}%`;

async function dbGet(table, params = "", needCount = false) {
  const headers = {
    apikey: DB_KEY,
    Authorization: `Bearer ${DB_KEY}`,
    ...(needCount ? { Prefer: "count=exact" } : {}),
  };
  const r = await fetch(`${DB_URL}/${table}?${params}`, { headers });
  if (!r.ok) return needCount ? { data: [], total: 0 } : [];
  const data = await r.json();
  if (needCount) {
    const cr = r.headers.get("Content-Range") || "";
    const total = cr.includes("/") ? parseInt(cr.split("/")[1], 10) : data.length;
    return { data, total: Number.isFinite(total) ? total : data.length };
  }
  return data;
}

async function fetchLiveDatabaseContext() {
  const [
    ventasRes,
    embudo,
    pagos,
    despachos,
    devolucionesRes,
    stockBajo,
    marketing,
    correos,
    visIA,
    clientes,
    mascotas,
    atencion,
    resenas,
    simulacion,
  ] = await Promise.all([
    dbGet("ventas", "select=total,nuevo_cliente,ocurrido_en,region,medio_pago&order=ocurrido_en.desc&limit=200", true),
    dbGet("embudo_diario", "select=fecha,sesiones,compras,ingresos&order=fecha.asc&limit=3000"),
    dbGet("pagos", "select=resultado,motivo_rechazo&order=intentado_en.desc&limit=250"),
    dbGet("despachos", "select=transportista,a_tiempo&a_tiempo=not.is.null&order=prometido_en.desc&limit=400"),
    dbGet("devoluciones", "select=motivo,monto_reembolso&order=solicitada_en.desc&limit=250", true),
    dbGet("products", "select=name,stock,low_stock&low_stock=eq.true&limit=20"),
    dbGet("marketing_diario", "select=fecha,canal,inversion,clics&order=fecha.desc&limit=200"),
    dbGet("campanas_correo", "select=ingresos,compras&order=fecha.desc&limit=80"),
    dbGet("visibilidad_ia", "select=mencionada,citada,asistente&order=fecha.desc&limit=250"),
    dbGet("clientes_resumen", "select=ticket_promedio,segmento&limit=400"),
    dbGet("mascotas", "select=especie&limit=400"),
    dbGet("atencion_cliente", "select=csat,primera_respuesta_seg&order=creado_en.desc&limit=300"),
    dbGet("resenas", "select=calificacion&order=publicada_en.desc&limit=150"),
    dbGet("simulacion", "select=ritmo&limit=1"),
  ]);

  // Aggregate embudo_diario by date
  const byDate = {};
  embudo.forEach((r) => {
    if (!byDate[r.fecha]) byDate[r.fecha] = { ingresos: 0, compras: 0, sesiones: 0 };
    byDate[r.fecha].ingresos += Number(r.ingresos || 0);
    byDate[r.fecha].compras += Number(r.compras || 0);
    byDate[r.fecha].sesiones += Number(r.sesiones || 0);
  });
  const dates = Object.keys(byDate).sort();
  const sumDates = (arr) =>
    arr.reduce(
      (a, d) => ({
        ingresos: a.ingresos + byDate[d].ingresos,
        compras: a.compras + byDate[d].compras,
        sesiones: a.sesiones + byDate[d].sesiones,
      }),
      { ingresos: 0, compras: 0, sesiones: 0 }
    );
  const hoyDate = dates[dates.length - 1] || "—";
  const ayerDate = dates[dates.length - 2] || "—";
  const hoy = byDate[hoyDate] || { ingresos: 0, compras: 0, sesiones: 0 };
  const ayer = byDate[ayerDate] || { ingresos: 0, compras: 0, sesiones: 0 };
  const s7 = sumDates(dates.slice(-7));
  const p7 = sumDates(dates.slice(-14, -7));
  const s30 = sumDates(dates.slice(-30));
  const p30 = sumDates(dates.slice(-60, -30));
  const deltaPct = (c, p) => (p > 0 ? `${c >= p ? "+" : ""}${(((c - p) / p) * 100).toFixed(1)}%` : "N/A");

  // Ventas AOV & new client rate
  const vRows = ventasRes.data;
  const vRev = vRows.reduce((s, r) => s + Number(r.total || 0), 0);
  const aov = vRows.length ? vRev / vRows.length : 0;
  const newRate = vRows.length ? (vRows.filter((r) => r.nuevo_cliente).length / vRows.length) * 100 : 0;

  // Pagos
  const aprob = pagos.filter((p) => p.resultado === "aprobado" || p.resultado === "approved").length;
  const tasaAprob = pagos.length ? (aprob / pagos.length) * 100 : 0;
  const rejMap = {};
  pagos.forEach((p) => {
    if (p.resultado !== "aprobado" && p.resultado !== "approved") {
      const m = p.motivo_rechazo || "Otro";
      rejMap[m] = (rejMap[m] || 0) + 1;
    }
  });
  const topRej = Object.entries(rejMap).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} (${v})`).join(", ") || "Ninguno";

  // Despachos SLA
  const aTiempo = despachos.filter((d) => d.a_tiempo === true).length;
  const slaPct = despachos.length ? (aTiempo / despachos.length) * 100 : 0;
  const transMap = {};
  despachos.forEach((d) => {
    const t = d.transportista || "Otro";
    transMap[t] = transMap[t] || { tot: 0, ok: 0 };
    transMap[t].tot++;
    if (d.a_tiempo) transMap[t].ok++;
  });
  const transStr = Object.entries(transMap).map(([k, v]) => `${k}: ${fmtPct((v.ok / v.tot) * 100)}`).join(" | ");

  // Devoluciones
  const devReemb = devolucionesRes.data.reduce((s, d) => s + Number(d.monto_reembolso || 0), 0);
  const motMap = {};
  devolucionesRes.data.forEach((d) => (motMap[d.motivo || "Otro"] = (motMap[d.motivo || "Otro"] || 0) + 1));
  const topMot = Object.entries(motMap).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} (${v})`).join(", ");

  // Marketing & IA
  const mktInv = marketing.reduce((s, m) => s + Number(m.inversion || 0), 0);
  const mktByCanal = {};
  marketing.forEach((m) => (mktByCanal[m.canal] = (mktByCanal[m.canal] || 0) + Number(m.inversion || 0)));
  const mktCanalStr = Object.entries(mktByCanal).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k}: ${fmtCLP(v)}`).join(" | ");
  const emailRev = correos.reduce((s, c) => s + Number(c.ingresos || 0), 0);
  const iaMenc = visIA.length ? (visIA.filter((v) => v.mencionada).length / visIA.length) * 100 : 0;
  const iaCit = visIA.length ? (visIA.filter((v) => v.citada).length / visIA.length) * 100 : 0;

  // Clientes, Mascotas, Atención, Reseñas
  const avgTicketCli = clientes.length ? clientes.reduce((s, c) => s + Number(c.ticket_promedio || 0), 0) / clientes.length : 0;
  const segMap = {};
  clientes.forEach((c) => (segMap[c.segmento || "Otro"] = (segMap[c.segmento || "Otro"] || 0) + 1));
  const segStr = Object.entries(segMap).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} (${v})`).join(", ");
  const espMap = {};
  mascotas.forEach((m) => (espMap[m.especie || "Otro"] = (espMap[m.especie || "Otro"] || 0) + 1));
  const espStr = Object.entries(espMap).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`).join(", ");
  const csatVals = atencion.filter((a) => a.csat != null).map((a) => Number(a.csat));
  const avgCsat = csatVals.length ? csatVals.reduce((a, b) => a + b, 0) / csatVals.length : 0;
  const avgResp = atencion.length ? atencion.reduce((s, a) => s + Number(a.primera_respuesta_seg || 0), 0) / atencion.length : 0;
  const avgStars = resenas.length ? resenas.reduce((s, r) => s + Number(r.calificacion || 0), 0) / resenas.length : 0;
  const lowStockStr = stockBajo.length ? stockBajo.slice(0, 5).map((p) => `${p.name} (stock: ${p.stock})`).join(", ") : "Sin alertas de bajo stock";

  return `
=== DATOS EN VIVO DIRECTOS DE LA BBDD DE L'ANIMALIER (CLP, solo lectura) ===
Simulación activa: ritmo ${simulacion[0]?.ritmo ?? "—"} | Total histórico de pedidos: ${ventasRes.total.toLocaleString("es-CL")} | Total histórico de devoluciones: ${devolucionesRes.total.toLocaleString("es-CL")}

[VENTAS Y COMPARATIVAS (embudo_diario)]
- HOY (${hoyDate}, día parcial en curso): Ingresos ${fmtCLP(hoy.ingresos)} | Compras ${hoy.compras.toLocaleString("es-CL")} | Sesiones ${hoy.sesiones.toLocaleString("es-CL")} | Conversión ${fmtPct(hoy.sesiones ? (hoy.compras / hoy.sesiones) * 100 : 0)}
- AYER (${ayerDate}, día completo): Ingresos ${fmtCLP(ayer.ingresos)} | Compras ${ayer.compras.toLocaleString("es-CL")} | Sesiones ${ayer.sesiones.toLocaleString("es-CL")}
- Variación HOY (parcial) vs. AYER (completo): Ingresos ${deltaPct(hoy.ingresos, ayer.ingresos)} | Compras ${deltaPct(hoy.compras, ayer.compras)}
- ÚLTIMOS 7 DÍAS: Ingresos ${fmtCLP(s7.ingresos)} (${deltaPct(s7.ingresos, p7.ingresos)} vs. 7d ant.) | Compras ${s7.compras.toLocaleString("es-CL")} (${deltaPct(s7.compras, p7.compras)}) | Conversión ${fmtPct(s7.sesiones ? (s7.compras / s7.sesiones) * 100 : 0)}
- ÚLTIMOS 30 DÍAS: Ingresos ${fmtCLP(s30.ingresos)} (${deltaPct(s30.ingresos, p30.ingresos)} vs. 30d ant.) | Compras ${s30.compras.toLocaleString("es-CL")} (${deltaPct(s30.compras, p30.compras)})
- Ticket promedio (AOV) últimos 200 pedidos: ${fmtCLP(aov)} | % Clientes nuevos: ${fmtPct(newRate)}

[PAGOS (últ. 250 intentos)]
- Tasa de aprobación: ${fmtPct(tasaAprob)} | Top motivos rechazo: ${topRej}

[LOGÍSTICA, INVENTARIO Y DEVOLUCIONES]
- SLA despachos a tiempo (entregas evaluables): ${fmtPct(slaPct)} | Por transportista: ${transStr}
- Devoluciones (muestra 250): Monto reembolsos ${fmtCLP(devReemb)} | Top motivos: ${topMot}
- Productos bajo stock: ${lowStockStr}

[MARKETING, EMAIL Y VISIBILIDAD IA]
- Inversión marketing reciente: ${fmtCLP(mktInv)} | Por canal: ${mktCanalStr}
- Ingresos email marketing (últ. 80 campañas): ${fmtCLP(emailRev)}
- Visibilidad IA (GEO): Mención ${fmtPct(iaMenc)} | Citada como fuente ${fmtPct(iaCit)}

[CLIENTES, MASCOTAS Y VOZ DEL CLIENTE]
- Ticket promedio por cliente (muestra 400): ${fmtCLP(avgTicketCli)} | Segmentos RFM: ${segStr}
- Mascotas (muestra 400): ${espStr}
- Atención al cliente: CSAT ${avgCsat.toFixed(2)}/5 | 1ª respuesta promedio ${Math.round(avgResp)}s
- Reseñas recientes: ${avgStars.toFixed(2)} / 5 estrellas
=== FIN DATOS BBDD ===
`.trim();
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.NVIDIA_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "Falta configurar NVIDIA_API_KEY en Vercel." });
  }

  const { messages, temperature = 0.3, top_p = 0.9, max_tokens = 768 } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: "Se requiere el arreglo 'messages'." });
  }

  // Fetch FRESH full-database context server-side so Nube answers ANY business question accurately!
  let dbContext = "";
  try {
    dbContext = await fetchLiveDatabaseContext();
  } catch (err) {
    console.warn("DB context fetch error:", err);
  }

  const enrichedMessages = messages.map((m, idx) => {
    if (idx === 0 && m.role === "system" && dbContext) {
      return { role: "system", content: `${m.content}\n\n${dbContext}` };
    }
    return m;
  });

  let lastStatus = 502;
  let lastError = "No se obtuvo respuesta de los modelos.";

  for (const model of MODELS) {
    try {
      const upstream = await fetch(NVIDIA_ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: enrichedMessages,
          temperature,
          top_p,
          max_tokens,
          stream: false,
          chat_template_kwargs: { enable_thinking: false },
        }),
      });

      if (upstream.ok) {
        const data = await upstream.json();
        return res.status(200).json({ ...data, used_model: model });
      }

      lastStatus = upstream.status;
      lastError = await upstream.text().catch(() => `HTTP ${upstream.status}`);
    } catch (err) {
      lastError = err.message || String(err);
    }
  }

  return res.status(lastStatus).json({ error: lastError.slice(0, 300) });
}
