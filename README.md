# Dashboard Animalie _ Curso IA Uchile 2026

Dashboard E-commerce en tiempo real para **L'Animalier** con **6 vistas interactivas**, comparativas históricas (*Hoy vs. Ayer*, *7d vs. 7d ant.*, *30d vs. 30d ant.*) y **Asistente IA (texto y voz)** potenciado por **NVIDIA Nemotron** a través de un proxy serverless en Vercel (`/api/chat`).

## Vistas
1. **Pulso en Vivo** — KPIs con *sparklines*, alertas en tiempo real, flujo de ingresos y últimos pedidos.
2. **Embudo y Pagos** — Conversión, abandono de carritos, rechazos de pago y búsquedas con fuga.
3. **Rentabilidad e IA** — Inversión en marketing, email marketing, margen bruto y visibilidad en IA (GEO).
4. **Logística y Stock** — SLA de despachos por transportista, motivos de devolución y bajo stock.
5. **Clientes y Mascotas** — Segmentación RFM, distribución de mascotas, CSAT y reseñas.
6. **Evolución Histórica** — Tendencia diaria Oct–Dic 2026 cruzada con calendario de eventos y feriados.

## Seguridad y Variables de Entorno
El proxy `/api/chat.js` requiere la variable de entorno en Vercel:
- `NVIDIA_API_KEY` — API Key de NVIDIA Integrate (`https://integrate.api.nvidia.com/v1`).

Modelo principal: `nvidia/nemotron-3.5-lightning-30b-a3b` (con *fallback* automático a `nvidia/nemotron-3-ultra-550b-a55b`).
