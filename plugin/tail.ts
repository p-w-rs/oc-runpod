// A line at the end of a model request (running pods), sent as a system message and never stored in the conversation.
// Same approach as oc-enhance's tail message.
// Providers cache the request up to breakpoints; OpenCode puts its last one on the final message. On a message that
// changes every request the cache entry would never be reused, so the breakpoint is pinned to the last stored message
// in front of it. Gemini routes write a new cache entry at every breakpoint, so they get no pin.
// The pin carries the cache lifetime OpenCode gives its own breakpoints (settings.cache.ttl, e.g. "1h"; without one the
// provider's default, five minutes on Anthropic). It must be exactly that one: Anthropic rejects a request in which a
// breakpoint with a longer lifetime follows one with a shorter lifetime. When the lifetime is not known there is no pin:
// the request is then cached as OpenCode alone would cache it.

type Part = Record<string, unknown>
interface Message { role?: string; content?: unknown }

/** A cache lifetime in the form OpenCode's cache settings accept ("5m", "1h"). */
const LIFETIME = /^\d+(ms|s|m|h|d)$/

/** A model as the model catalog lists it (only what the lifetime needs). */
export interface ModelEntry { readonly id?: string; readonly providerID?: string; readonly settings?: unknown }
/** The model of a request. */
export interface ModelRef { readonly providerID?: string; readonly id?: string }
/** The lifetime for a pin: OpenCode's for the model (no ttl: the provider's default), or false when it is not known. */
export type Lifetime = { readonly ttl?: string } | false

const ttlOf = (settings: unknown): string | undefined => {
  const cache = settings && typeof settings === "object" ? (settings as { cache?: unknown }).cache : undefined
  const ttl = cache && typeof cache === "object" ? (cache as { ttl?: unknown }).ttl : undefined
  return typeof ttl === "string" && LIFETIME.test(ttl) ? ttl : undefined
}

/**
 * The lifetime OpenCode puts on its cache breakpoints for a model: settings.cache.ttl of the model as the catalog lists
 * it (the provider's settings merged with the model's). OpenCode ignores cache settings on variants, and so does this.
 * A model the catalog does not list (a hidden one) has the lifetime all its provider's listed models share; when none of
 * them is listed, it has none if no model has one. Anything else is not known.
 */
export function cacheLifetime(models: readonly ModelEntry[], model: ModelRef | undefined): Lifetime {
  if (!model) return false
  const entry = models.find(item => item.providerID === model.providerID && item.id === model.id)
  const peers = entry ? [entry] : models.filter(item => item.providerID === model.providerID)
  if (!peers.length) return models.some(item => ttlOf(item.settings)) ? false : {}
  const ttls = new Set(peers.map(item => ttlOf(item.settings)))
  if (ttls.size !== 1) return false
  const [ttl] = ttls
  return ttl ? { ttl } : {}
}

/**
 * Reads a model's lifetime from the current model catalog at each call, so a changed setting applies to the next
 * request, as it does for OpenCode's own breakpoints. When the catalog cannot be read, the last one read is used.
 */
export function lifetimes(list: () => Promise<unknown>): (model: ModelRef | undefined) => Promise<Lifetime> {
  let known: readonly ModelEntry[] | undefined
  return async model => {
    if (!model) return false
    try {
      const raw = await list()
      const models = Array.isArray(raw) ? raw : (raw as { data?: unknown } | undefined)?.data
      if (Array.isArray(models)) known = models as ModelEntry[]
    } catch {}
    return known ? cacheLifetime(known, model) : false
  }
}

/** Puts a cache breakpoint on the last part of the last non-system message (unless one is there already). */
export function pinCache(messages: unknown[], modelID = "", ttl?: string): void {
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
    next[at] = { ...parts[at], cache: { type: "ephemeral", ...(ttl && LIFETIME.test(ttl) && { ttl }) } }
    messages[index] = { ...message, content: next }
    return
  }
}

/** Appends the tail message and pins the cache in front of it with the model's lifetime (no pin when it is not known). */
export function appendTail(messages: unknown[], texts: readonly string[], modelID?: string, lifetime: Lifetime = {}): void {
  if (!texts.length) return
  if (lifetime) pinCache(messages, modelID, lifetime.ttl)
  messages.push({ role: "system", content: [{ type: "text", text: texts.join("\n\n") }] })
}
