// Model calls: OpenRouter when OPENROUTER_API_KEY is set, otherwise a local Ollama model.
// Exports: askModel.

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const DEFAULT_OPENROUTER_MODEL = "google/gemma-4-31b-it:free";
const OLLAMA_URL = "http://127.0.0.1:11434/api/chat";
const DEFAULT_OLLAMA_MODEL = "baytout3/qwen3.5-uncensored:9b";

/** Chat completion from OpenRouter, or Ollama when no OpenRouter key is present. */
export async function askModel(messages) {
  if (process.env.OPENROUTER_API_KEY) {
    return askOpenRouter(messages);
  }
  return askOllama(messages);
}

async function askOpenRouter(messages) {
  const model = process.env.DIM_MODEL || DEFAULT_OPENROUTER_MODEL;
  const res = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
      "X-Title": "dim-build-harness",
    },
    body: JSON.stringify({ model, messages, temperature: 0.3 }),
  });
  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${await res.text()}`);
  const { choices } = await res.json();
  return choices?.[0]?.message?.content ?? "";
}

async function askOllama(messages) {
  const model = process.env.DIM_OLLAMA_MODEL || DEFAULT_OLLAMA_MODEL;
  const res = await fetch(OLLAMA_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      messages,
      stream: false,
      think: false,
      options: { temperature: 0.3, num_predict: 500 },
    }),
  });
  if (!res.ok) throw new Error(`Ollama ${res.status}: ${await res.text()}`);
  const { message } = await res.json();
  return message?.content || message?.thinking || "";
}
