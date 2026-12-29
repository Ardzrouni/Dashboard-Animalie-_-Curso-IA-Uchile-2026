// L'Animalier — AI Assistant (Text + Voice) via secure Vercel proxy (/api/chat)
// Primary model: nvidia/nemotron-3.5-lightning-30b-a3b (fast, low-latency for text & voice)

const AI_CONFIG = {
  endpoint: "/api/chat",
};

const AIState = {
  open: false,
  busy: false,
  listening: false,
  speaking: false,
  history: [],
  recognition: null,
  voiceTimer: null,
  voiceFinal: "",
  voiceInterim: "",
};

function getDashboardSnapshot() {
  const viewTitle = document.getElementById("viewTitle")?.textContent || "Desconocida";
  const viewQuestion = document.getElementById("viewQuestion")?.textContent || "";
  const lastSync = document.getElementById("lastSync")?.textContent || "";
  const simChip = document.getElementById("simChip")?.textContent || "";
  const activeCmp = document.querySelector(".cmp-btn.active")?.textContent || "";

  const kpis = Array.from(document.querySelectorAll(".kpi-card")).map((card) => {
    const label = card.querySelector(".kpi-label")?.innerText.trim() || "";
    const value = card.querySelector(".kpi-value")?.innerText.trim() || "";
    const delta = card.querySelector(".kpi-delta-row")?.innerText.trim().replace(/\s+/g, " ") || "";
    return `- ${label}: ${value} (${delta})`;
  });

  const alerts = Array.from(document.querySelectorAll(".alert-item")).map((item) => {
    const t = item.querySelector(".alert-title")?.innerText.trim() || "";
    const d = item.querySelector(".alert-desc")?.innerText.trim() || "";
    return `- ${t}: ${d}`;
  });

  const tableRows = [];
  document.querySelectorAll("table").forEach((tbl) => {
    const title = tbl.closest(".card")?.querySelector(".card-title")?.innerText.trim() || "Tabla";
    const headers = Array.from(tbl.querySelectorAll("thead th")).map((th) => th.innerText.trim());
    const rows = Array.from(tbl.querySelectorAll("tbody tr"))
      .slice(0, 6)
      .map((tr) =>
        Array.from(tr.querySelectorAll("td"))
          .map((td) => td.innerText.trim().replace(/\s+/g, " "))
          .join(" | ")
      );
    if (rows.length) {
      tableRows.push(`[${title}] (${headers.join(" | ")})\n` + rows.map((r) => `  • ${r}`).join("\n"));
    }
  });

  return `
Vista activa: ${viewTitle} ("${viewQuestion}")
Comparativa seleccionada: ${activeCmp}
${lastSync} | ${simChip}

KPIs visibles en pantalla:
${kpis.length ? kpis.join("\n") : "- Sin KPIs cargados"}

Alertas visibles:
${alerts.length ? alerts.join("\n") : "- Ninguna alerta activa"}

Tablas visibles (extracto):
${tableRows.length ? tableRows.join("\n\n") : "- Sin tablas"}
`.trim();
}

function buildSystemPrompt(mode) {
  const viewTitle = document.getElementById("viewTitle")?.textContent || "Pulso en Vivo";
  const voiceRule =
    mode === "voice"
      ? "IMPORTANTE: El usuario habló por voz. Responde en un máximo de 3 frases cortas, naturales y directas, sin markdown ni símbolos raros, para que suene perfecto al leerse en voz alta."
      : "Responde de forma clara, precisa y estructurada (puedes usar viñetas breves y negritas) como Data Analyst senior.";

  return `Eres Nube, una gatita analista de IA amable, directa y precisa para el dashboard e-commerce en tiempo real de L'Animalier (moneda: CLP, Chile).
Tienes ACCESO DIRECTO A TODA LA BASE DE DATOS en tiempo real (los datos exactos de todas las áreas se adjuntan debajo en cada consulta).
Responde SIEMPRE con los números reales de la BBDD sin importar en qué pestaña esté parado el usuario (no digas que faltan datos por la pestaña actual).
El usuario está mirando actualmente la pestaña "${viewTitle}".
Cuando compares HOY vs. AYER aclara brevemente si el día de hoy aún es parcial en curso.
${voiceRule}`;
}

function stripThinking(text) {
  return (text || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

function formatSimpleMarkdown(text) {
  const safe = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return safe
    .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\n/g, "<br>");
}

function appendMessage(role, text, meta = {}) {
  const list = document.getElementById("aiMessages");
  if (!list) return null;

  const wrap = document.createElement("div");
  wrap.className = `ai-msg ai-msg-${role}`;

  const bubble = document.createElement("div");
  bubble.className = "ai-bubble";
  if (role === "assistant") {
    bubble.innerHTML = formatSimpleMarkdown(text);
  } else {
    bubble.textContent = text;
  }

  if (meta.voice) {
    const tag = document.createElement("div");
    tag.className = "ai-msg-meta";
    tag.innerHTML = `<i data-lucide="mic" style="width:11px;height:11px;"></i> Voz`;
    wrap.appendChild(tag);
  }

  wrap.appendChild(bubble);
  list.appendChild(wrap);
  list.scrollTop = list.scrollHeight;
  if (window.lucide) lucide.createIcons();
  return bubble;
}

function stopSpeaking() {
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  AIState.speaking = false;
  const stopBtn = document.getElementById("aiStopVoice");
  if (stopBtn) stopBtn.hidden = true;
}

function speakText(text) {
  if (!("speechSynthesis" in window)) return;
  stopSpeaking();

  const clean = text
    .replace(/[*_`#]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const utter = new SpeechSynthesisUtterance(clean);
  utter.lang = "es-CL";
  utter.rate = 1.05;

  const voices = window.speechSynthesis.getVoices();
  const esVoice =
    voices.find((v) => v.lang.toLowerCase() === "es-cl") ||
    voices.find((v) => v.lang.toLowerCase().startsWith("es-"));
  if (esVoice) utter.voice = esVoice;

  const stopBtn = document.getElementById("aiStopVoice");
  utter.onstart = () => {
    AIState.speaking = true;
    if (stopBtn) stopBtn.hidden = false;
  };
  utter.onend = () => {
    AIState.speaking = false;
    if (stopBtn) stopBtn.hidden = true;
  };
  utter.onerror = () => {
    AIState.speaking = false;
    if (stopBtn) stopBtn.hidden = true;
  };

  window.speechSynthesis.speak(utter);
}

async function sendToAI(userText, mode = "text") {
  const prompt = (userText || "").trim();
  if (!prompt || AIState.busy) return;

  stopSpeaking();
  AIState.busy = true;
  updateAIControls();

  appendMessage("user", prompt, { voice: mode === "voice" });
  const pendingBubble = appendMessage("assistant", "Analizando el panel...");
  pendingBubble.classList.add("ai-typing");

  const messages = [
    { role: "system", content: buildSystemPrompt(mode) },
    ...AIState.history.slice(-6),
    { role: "user", content: prompt },
  ];

  try {
    const res = await fetch(AI_CONFIG.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages,
        temperature: 0.4,
        top_p: 0.9,
        max_tokens: 1536,
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || `HTTP ${res.status}`);
    }

    const data = await res.json();
    const raw = data?.choices?.[0]?.message?.content || "";
    const answer = stripThinking(raw) || "No recibí contenido del modelo. Intenta reformular la pregunta.";

    pendingBubble.classList.remove("ai-typing");
    pendingBubble.innerHTML = formatSimpleMarkdown(answer);

    AIState.history.push({ role: "user", content: prompt });
    AIState.history.push({ role: "assistant", content: answer });

    if (mode === "voice") {
      speakText(answer);
    }
  } catch (err) {
    console.error("AI Error:", err);
    pendingBubble.classList.remove("ai-typing");
    const isCorsOrNet = err.name === "TypeError" && /fetch/i.test(err.message);
    const helpMsg = isCorsOrNet
      ? "No se pudo conectar directamente desde el navegador (posible bloqueo **CORS** de `integrate.api.nvidia.com` o falta de red). Para producción u operación estable en navegador se recomienda un pequeño proxy backend (p. ej. Vercel Function)."
      : `Error al consultar el modelo: \`${err.message}\``;
    pendingBubble.innerHTML = formatSimpleMarkdown(helpMsg);
  } finally {
    AIState.busy = false;
    updateAIControls();
    const list = document.getElementById("aiMessages");
    if (list) list.scrollTop = list.scrollHeight;
  }
}

function updateAIControls() {
  const sendBtn = document.getElementById("aiSendBtn");
  const micBtn = document.getElementById("aiMicBtn");
  const input = document.getElementById("aiInput");
  const status = document.getElementById("aiStatusText");

  if (sendBtn) sendBtn.disabled = AIState.busy;
  if (input) input.disabled = AIState.busy;
  if (micBtn) {
    micBtn.classList.toggle("listening", AIState.listening);
    micBtn.title = AIState.listening ? "Detener micrófono" : "Hablar por voz";
  }
  if (status) {
    if (AIState.listening) status.textContent = "Escuchando... habla ahora";
    else if (AIState.busy) status.textContent = "Nube está pensando...";
    else status.textContent = "Tu gatita analista · Texto y voz";
  }
}

function finalizeVoiceCapture() {
  clearTimeout(AIState.voiceTimer);
  AIState.voiceTimer = null;

  const fullText = `${AIState.voiceFinal} ${AIState.voiceInterim}`.replace(/\s+/g, " ").trim();
  const input = document.getElementById("aiInput");
  if (input) input.value = "";

  AIState.voiceFinal = "";
  AIState.voiceInterim = "";

  if (AIState.recognition) {
    try { AIState.recognition.stop(); } catch (_) {}
  }
  AIState.listening = false;
  updateAIControls();

  if (fullText) {
    sendToAI(fullText, "voice");
  }
}

function toggleVoiceInput() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    appendMessage("assistant", "Tu navegador no soporta reconocimiento de voz (usa Chrome o Edge).");
    return;
  }

  if (AIState.listening && AIState.recognition) {
    finalizeVoiceCapture();
    return;
  }

  stopSpeaking();
  AIState.voiceFinal = "";
  AIState.voiceInterim = "";

  const rec = new SpeechRec();
  rec.lang = "es-CL";
  rec.continuous = true;
  rec.interimResults = true;
  rec.maxAlternatives = 1;
  AIState.recognition = rec;

  rec.onstart = () => {
    AIState.listening = true;
    updateAIControls();
  };

  rec.onresult = (event) => {
    let finalChunk = "";
    let interimChunk = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const piece = event.results[i][0]?.transcript || "";
      if (event.results[i].isFinal) finalChunk += piece + " ";
      else interimChunk += piece;
    }
    if (finalChunk) AIState.voiceFinal += finalChunk;
    AIState.voiceInterim = interimChunk;

    const preview = `${AIState.voiceFinal} ${AIState.voiceInterim}`.replace(/\s+/g, " ").trim();
    const input = document.getElementById("aiInput");
    if (input) input.value = preview;

    clearTimeout(AIState.voiceTimer);
    AIState.voiceTimer = setTimeout(() => finalizeVoiceCapture(), 1800);
  };

  rec.onerror = (event) => {
    console.warn("Speech error:", event.error);
    clearTimeout(AIState.voiceTimer);
    AIState.listening = false;
    updateAIControls();
    if (event.error !== "no-speech" && event.error !== "aborted") {
      appendMessage("assistant", `No pude capturar el audio (${event.error}). Verifica el permiso del micrófono.`);
    }
  };

  rec.onend = () => {
    const hasText = `${AIState.voiceFinal} ${AIState.voiceInterim}`.trim().length > 0;
    if (hasText && AIState.listening) {
      finalizeVoiceCapture();
      return;
    }
    AIState.listening = false;
    updateAIControls();
  };

  rec.start();
}

function toggleAIDrawer(forceState) {
  AIState.open = typeof forceState === "boolean" ? forceState : !AIState.open;
  const drawer = document.getElementById("aiDrawer");
  const fab = document.getElementById("aiFab");
  if (drawer) drawer.classList.toggle("open", AIState.open);
  if (fab) fab.classList.toggle("hidden", AIState.open);
  if (AIState.open) {
    setTimeout(() => document.getElementById("aiInput")?.focus(), 180);
  }
}

function playCatMeow() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    // Gentle cat meow using dual oscillators + resonant formant filter
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = "triangle";
    osc2.type = "sine";

    // Pitch contour: "m-i-a-u" (rising gently then falling)
    osc1.frequency.setValueAtTime(420, now);
    osc1.frequency.exponentialRampToValueAtTime(760, now + 0.14);
    osc1.frequency.exponentialRampToValueAtTime(520, now + 0.36);
    osc1.frequency.exponentialRampToValueAtTime(340, now + 0.56);

    osc2.frequency.setValueAtTime(840, now);
    osc2.frequency.exponentialRampToValueAtTime(1420, now + 0.14);
    osc2.frequency.exponentialRampToValueAtTime(980, now + 0.36);
    osc2.frequency.exponentialRampToValueAtTime(640, now + 0.56);

    filter.type = "bandpass";
    filter.Q.setValueAtTime(3.2, now);
    filter.frequency.setValueAtTime(900, now);
    filter.frequency.exponentialRampToValueAtTime(1850, now + 0.15);
    filter.frequency.exponentialRampToValueAtTime(1000, now + 0.55);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.18, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.3);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.58);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.6);
    osc2.stop(now + 0.6);
    osc1.onended = () => ctx.close().catch(() => {});
  } catch (_) {}
}

function initAIAssistant() {
  const fab = document.getElementById("aiFab");
  const closeBtn = document.getElementById("aiCloseBtn");
  const form = document.getElementById("aiForm");
  const input = document.getElementById("aiInput");
  const micBtn = document.getElementById("aiMicBtn");
  const stopVoiceBtn = document.getElementById("aiStopVoice");
  const chips = document.getElementById("aiQuickChips");

  fab?.addEventListener("click", () => {
    playCatMeow();
    toggleAIDrawer(true);
  });
  closeBtn?.addEventListener("click", () => {
    stopSpeaking();
    toggleAIDrawer(false);
  });
  micBtn?.addEventListener("click", toggleVoiceInput);
  stopVoiceBtn?.addEventListener("click", stopSpeaking);

  form?.addEventListener("submit", (e) => {
    e.preventDefault();
    const val = input.value;
    input.value = "";
    sendToAI(val, "text");
  });

  chips?.addEventListener("click", (e) => {
    const btn = e.target.closest(".ai-chip");
    if (btn) sendToAI(btn.dataset.prompt || btn.textContent, "text");
  });

  if (window.lucide) lucide.createIcons();
}

document.addEventListener("DOMContentLoaded", initAIAssistant);
