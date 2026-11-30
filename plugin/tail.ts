// A line at the end of a model request (running pods), sent as a system message and never stored in the conversation.
// Same approach as oc-enhance's tail message.
// Providers cache the request up to breakpoints; OpenCode puts its last one on the final message. On a message that
// changes every request the cache entry would never be reused, so the breakpoint is pinned to the last stored message
// in front of it. Gemini routes write a new cache entry at every breakpoint, so they get no pin.

type Part = Record<string, unknown>
interface Message { role?: string; content?: unknown }

/** Puts a cache breakpoint on the last part of the last non-system message (unless one is there already). */
export function pinCache(messages: unknown[], modelID = ""): void {
  if (/gemini/i.test(modelID)) return
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index] as Message | undefined
    if (!message || message.role === "system") continue
    if (!Array.isArray(message.content) || !message.content.length) return
    const parts = message.content as Part[]
    let at = -1
    for (let i = parts.length - 1; i >= 0 && at < 0; i--) if (parts[i]!.type === "text") at = i
    for (let i = parts.length - 1; i >= 0 && at < 0; i--) if (!["reasoning", "compaction", "effort"].includes(String(parts[i]!.type))) at = i
    if (at < 0 || parts[at]!.cache) return
    const next = parts.slice()
    next[at] = { ...parts[at], cache: { type: "ephemeral" } }
    messages[index] = { ...message, content: next }
    return
  }
}

/** Appends the tail message (and pins the cache in front of it). */
export function appendTail(messages: unknown[], texts: readonly string[], modelID?: string): void {
  if (!texts.length) return
  pinCache(messages, modelID)
  messages.push({ role: "system", content: [{ type: "text", text: texts.join("\n\n") }] })
}
