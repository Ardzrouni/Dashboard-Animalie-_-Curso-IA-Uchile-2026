// Vercel Serverless Function — Secure proxy for NVIDIA Integrate AI API
// Avoids browser CORS errors and keeps NVIDIA_API_KEY hidden on the server.

const ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions";
const MODELS = [
  "nvidia/nemotron-3.5-lightning-30b-a3b",
  "nvidia/nemotron-3.5-bolt-e4b",
];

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

  let lastStatus = 502;
  let lastError = "No se obtuvo respuesta de los modelos.";

  for (const model of MODELS) {
    try {
      const upstream = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages,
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
