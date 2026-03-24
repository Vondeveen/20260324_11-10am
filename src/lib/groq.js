/**
 * Groq API client with multi-model routing.
 *
 * Model strategy:
 *   llama-3.1-8b-instant       → fast summarisation / pre-processing
 *   llama-3.3-70b-versatile    → main legal analysis (highest quality)
 *   mixtral-8x7b-32768         → strategy chat (large context window)
 */

export const MODELS = {
  FAST:     'llama-3.1-8b-instant',
  ANALYSIS: 'llama-3.3-70b-versatile',
  CHAT:     'llama-3.3-70b-versatile',
}

/**
 * @param {string} apiKey
 * @param {{ model: string, messages: Array<{role:string,content:string}>, maxTokens?: number, temperature?: number }} opts
 * @returns {Promise<string>}
 */
export async function groqCall(apiKey, { model, messages, maxTokens = 1000, temperature = 0.2 }) {
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    throw new Error(err?.error?.message ?? `Groq API error ${res.status}`)
  }

  const data = await res.json()
  return data.choices?.[0]?.message?.content ?? ''
}

/**
 * Strip markdown fences and parse JSON
 * @param {string} raw
 * @returns {any}
 */
export function parseJSON(raw) {
  const clean = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim()
  return JSON.parse(clean)
}

/**
 * @param {string} text
 * @param {number} maxChars
 * @param {string} label
 * @returns {string}
 */
export function truncate(text, maxChars, label) {
  if (!text || text.length <= maxChars) return text || '(not provided)'
  return text.slice(0, maxChars) +
    `\n\n[${label} truncated to ${maxChars.toLocaleString()} of ${text.length.toLocaleString()} chars]`
}
