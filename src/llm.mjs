// Model calls: one OpenAI-compatible request, with OpenRouter, a local OpenCode install and Ollama
// as presets. Exports: askModel, chosenModel.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const OPENROUTER_BASE = "https://openrouter.ai/api/v1";
const DEFAULT_OPENROUTER_MODEL = "google/gemma-4-31b-it:free";
const OLLAMA_URL = "http://127.0.0.1:11434/api/chat";
const DEFAULT_OLLAMA_MODEL = "baytout3/qwen3.5-uncensored:9b";
const DEFAULT_OPENCODE_MODEL = "opencode-go/iceman-contributor-free";
const REQUEST_TIMEOUT_MS = 300_000;

/**
 * Which endpoint and model the environment selects, in the order the settings are checked:
 * DIM_BASE_URL (any OpenAI-compatible server), DIM_OPENCODE_MODEL (an OpenCode install and its own
 * sign-in), OPENROUTER_API_KEY, and finally local Ollama.
 */
export function chosenModel() {
  if (process.env.DIM_BASE_URL) {
    const model = process.env.DIM_MODEL;
    if (!model) throw new Error("DIM_BASE_URL is set, so DIM_MODEL must name a model from that server.");
    return { kind: "openai", label: `${model} via ${process.env.DIM_BASE_URL}`, baseUrl: process.env.DIM_BASE_URL };
  }
  if (process.env.DIM_OPENCODE_MODEL) {
    const model = process.env.DIM_OPENCODE_MODEL;
    return { kind: "opencode", label: `${model} via the local OpenCode app`, model };
  }
  if (process.env.OPENROUTER_API_KEY) {
    const model = process.env.DIM_MODEL || DEFAULT_OPENROUTER_MODEL;
    return { kind: "openrouter", label: `${model} via OpenRouter`, model, baseUrl: OPENROUTER_BASE };
  }
  const model = process.env.DIM_OLLAMA_MODEL || DEFAULT_OLLAMA_MODEL;
  return { kind: "ollama", label: `${model} via local Ollama`, model };
}

/** Chat completion from the endpoint chosenModel picked. */
export async function askModel(messages) {
  const target = chosenModel();
  if (target.kind === "ollama") return askOllama(target.model, messages);
  if (target.kind === "opencode") return askOpencode(target.model, messages);
  return askOpenAiCompatible(target, messages);
}

async function askOpenAiCompatible({ kind, baseUrl, model }, messages) {
  const headers = { "Content-Type": "application/json" };
  if (kind === "openrouter") {
    headers.Authorization = `Bearer ${process.env.OPENROUTER_API_KEY}`;
    headers["X-Title"] = "dim-build-harness";
  } else if (process.env.DIM_API_KEY) {
    headers.Authorization = `Bearer ${process.env.DIM_API_KEY}`;
  }

  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ model, messages, temperature: 0.3 }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`${kind} ${res.status}: ${await res.text()}`);
  const { choices } = await res.json();
  const answer = choices?.[0]?.message?.content ?? "";
  if (!answer.trim()) throw new Error(`${kind} returned an empty message`);
  return answer;
}

/**
 * One stateless generation through the running OpenCode app, so a model the app already signed in
 * for needs no second API key. `modelRef` is "provider/model", e.g. "opencode-go/iceman-contributor-free".
 */
async function askOpencode(modelRef, messages) {
  const cut = modelRef.indexOf("/");
  if (cut < 1) throw new Error(`DIM_OPENCODE_MODEL must look like provider/model, got "${modelRef}"`);
  const body = JSON.stringify({
    prompt: messages.map((m) => m.content).join("\n\n"),
    model: { providerID: modelRef.slice(0, cut), id: modelRef.slice(cut + 1) },
  });
  const bin = process.env.DIM_OPENCODE_BIN || "opencode";

  let stdout;
  try {
    ({ stdout } = await execFileAsync(bin, ["api", "POST", "/api/experimental/generate/text", "-d", body], {
      timeout: REQUEST_TIMEOUT_MS,
      maxBuffer: 10 * 1024 * 1024,
    }));
  } catch (err) {
    const detail = parseOpencodeReply(err.stdout) ?? err.message.split("\n")[0];
    throw new Error(`OpenCode ${modelRef}: ${detail}`);
  }

  const failure = parseOpencodeReply(stdout);
  if (failure) throw new Error(`OpenCode ${modelRef}: ${failure}`);
  return JSON.parse(stdout).data.text;
}

/** The error message in an OpenCode reply, or undefined when the reply is a normal answer. */
function parseOpencodeReply(stdout) {
  try {
    const parsed = JSON.parse(String(stdout).trim());
    if (parsed._tag) return parsed.message ?? parsed._tag;
    return parsed.data?.text ? undefined : "empty reply";
  } catch {
    return undefined;
  }
}

async function askOllama(model, messages) {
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
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Ollama ${res.status}: ${await res.text()}`);
  const { message } = await res.json();
  return message?.content || message?.thinking || "";
}
