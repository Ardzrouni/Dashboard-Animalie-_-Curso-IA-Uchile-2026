// L'Animalier — Read-only Supabase/PostgREST + Realtime WebSocket layer
const SUPABASE_ORIGIN = "https://db.lanimalier.cl";
const DB_URL = `${SUPABASE_ORIGIN}/rest/v1`;
const DB_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImxhbmltYWxpZXIiLCJyb2xlIjoiYW5vbiIsImlhdCI6MTc4Njc1NDcyMSwiZXhwIjoyMTAyMTE0NzIxfQ.17qeMGwPJ7KVKgiU__fYEk1UzGhqdLrBZtQ2cUeY1EU";

const supabaseClient =
  window.supabase && window.supabase.createClient
    ? window.supabase.createClient(SUPABASE_ORIGIN, DB_KEY, {
        realtime: { params: { eventsPerSecond: 10 } },
      })
    : null;

const BASE_HEADERS = {
  apikey: DB_KEY,
  Authorization: `Bearer ${DB_KEY}`,
};

async function query(table, params = "", needCount = false) {
  const url = `${DB_URL}/${table}${params ? `?${params}` : ""}`;
  const headers = needCount
    ? { ...BASE_HEADERS, Prefer: "count=exact" }
    : BASE_HEADERS;

  const res = await fetch(url, { headers, cache: "no-store" });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} en ${table}`);
  }
  const data = await res.json();
  if (needCount) {
    const cr = res.headers.get("Content-Range") || "";
    const total = cr.includes("/") ? parseInt(cr.split("/")[1], 10) : data.length;
    return { data, total: Number.isFinite(total) ? total : data.length };
  }
  return data;
}

const API = {
  async getSimulacion() {
    const rows = await query("simulacion", "select=*&limit=1");
    return rows[0] || null;
  },

  async getPulsoData() {
    const [
      ventasRes,
      pagosRecent,
      despachosRecent,
      stockBajo,
      devolucionesTotal,
      embudoRecent,
    ] = await Promise.all([
      query(
        "ventas",
        "select=id,order_id,ocurrido_en,total,subtotal,descuento,envio,unidades,canal,dispositivo,fuente,medio_pago,region,estado,nuevo_cliente&order=ocurrido_en.desc&limit=200",
        true
      ),
      query(
        "pagos",
        "select=intentado_en,medio,emisor,resultado,motivo_rechazo,monto,puntaje_riesgo,con_3ds&order=intentado_en.desc&limit=250"
      ),
      query(
        "despachos",
        "select=venta_id,region,metodo,transportista,estado,a_tiempo&a_tiempo=not.is.null&order=prometido_en.desc&limit=250"
      ),
      query(
        "inventario_diario",
        "select=fecha,slug,familia,stock_cierre,agotado&order=fecha.desc&limit=120"
      ),
      query("devoluciones", "select=id&limit=1", true),
      query(
        "embudo_diario",
        "select=fecha,sesiones,compras,ingresos&order=fecha.desc&limit=800"
      ),
    ]);

    return {
      ventas: ventasRes.data,
      ventasTotal: ventasRes.total,
      pagos: pagosRecent,
      despachos: despachosRecent,
      stockBajo,
      devolucionesTotal: devolucionesTotal.total,
      embudo: embudoRecent,
    };
  },

  async getEmbudoData() {
    const [embudo, pagos, busquedas, carritos] = await Promise.all([
      query(
        "embudo_diario",
        "select=fecha,fuente,dispositivo,sesiones,vieron_producto,agregaron_bolsa,iniciaron_pago,compras,ingresos&order=fecha.desc&limit=300"
      ),
      query(
        "pagos",
        "select=medio,tipo_tarjeta,emisor,cuotas,sin_interes,resultado,motivo_rechazo,puntaje_riesgo,con_3ds,monto&order=intentado_en.desc&limit=400"
      ),
      query(
        "busquedas",
        "select=fecha,termino,busquedas,con_resultados,clics,compras&order=fecha.desc&limit=200"
      ),
      query(
        "carritos",
        "select=dispositivo,fuente,estado,unidades,valor&order=creado_en.desc&limit=300"
      ),
    ]);
    return { embudo, pagos, busquedas, carritos };
  },

  async getRentabilidadData() {
    const [marketing, correos, visibilidadIA, costos, productos] =
      await Promise.all([
        query(
          "marketing_diario",
          "select=fecha,canal,inversion,impresiones,clics&order=fecha.desc&limit=200"
        ),
        query(
          "campanas_correo",
          "select=fecha,nombre,tipo,segmento,enviados,entregados,aperturas,clics,compras,ingresos,bajas&order=fecha.desc&limit=80"
        ),
        query(
          "visibilidad_ia",
          "select=fecha,asistente,consulta,mencionada,posicion,citada,competidor_principal,sentimiento&order=fecha.desc&limit=300"
        ),
        query("costos_producto", "select=slug,costo_unitario,proveedor,pais_origen,plazo_reposicion_dias"),
        query("products", "select=slug,name,family,price,stock,low_stock"),
      ]);
    return { marketing, correos, visibilidadIA, costos, productos };
  },

  async getOperacionData() {
    const [despachos, inventario, devoluciones, productos] = await Promise.all([
      query(
        "despachos",
        "select=region,metodo,transportista,estado,a_tiempo&a_tiempo=not.is.null&order=prometido_en.desc&limit=500"
      ),
      query(
        "inventario_diario",
        "select=fecha,slug,familia,stock_cierre,unidades_vendidas,reposicion,agotado&order=fecha.desc&limit=240"
      ),
      query(
        "devoluciones",
        "select=slug,familia,talla,color,cantidad,monto_reembolso,motivo,estado,solicitada_en&order=solicitada_en.desc&limit=300"
      ),
      query("products", "select=slug,name,family,stock,low_stock"),
    ]);
    return { despachos, inventario, devoluciones, productos };
  },

  async getClientesData() {
    const [resumen, mascotas, atencion, resenas] = await Promise.all([
      query(
        "clientes_resumen",
        "select=region,canal_adquisicion,tramo_edad,compras_totales,gasto_total,ticket_promedio,dias_sin_comprar,nivel,segmento&limit=500"
      ),
      query(
        "mascotas",
        "select=especie,raza,tamano,peso_kg,sexo&limit=500"
      ),
      query(
        "atencion_cliente",
        "select=canal,motivo,atendido_por,escalado,primera_respuesta_seg,estado,minutos_resolucion,csat&order=creado_en.desc&limit=400"
      ),
      query(
        "resenas",
        "select=slug,familia,calificacion,titulo,comentario,publicada_en&order=publicada_en.desc&limit=100"
      ),
    ]);
    return { resumen, mascotas, atencion, resenas };
  },

  async getHistoricoData() {
    const [embudo, marketing, calendario] = await Promise.all([
      query(
        "embudo_diario",
        "select=fecha,sesiones,compras,ingresos&order=fecha.asc&limit=3000"
      ),
      query(
        "marketing_diario",
        "select=fecha,canal,inversion,clics&order=fecha.asc&limit=1000"
      ),
      query(
        "calendario",
        "select=fecha,dia_semana,fin_de_semana,feriado,evento_comercial,fin_de_mes&order=fecha.asc"
      ),
    ]);
    return { embudo, marketing, calendario };
  },
};
