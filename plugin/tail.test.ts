import { test } from "node:test"
import assert from "node:assert/strict"
import { appendTail, cacheLifetime, lifetimes, pinCache } from "./tail.js"

const claude = { providerID: "anthropic", id: "claude-sonnet-5-5" }
const conversation = () => [
  { role: "user", content: [{ type: "text", text: "Read the file" }] },
  { role: "assistant", content: [{ type: "tool-call", id: "t1", name: "read", input: { path: "a" } }] },
  { role: "tool", content: [{ type: "tool-result", id: "t1", name: "read", result: "contents" }] },
] as any[]

test("cacheLifetime: the lifetime OpenCode gives the model's cache breakpoints", () => {
  const models = [
    { providerID: "anthropic", id: "claude-sonnet-5-5", settings: { cache: { ttl: "1h" } } },
    { providerID: "anthropic", id: "claude-haiku-5-5", settings: { cache: { ttl: "1h" } } },
    { providerID: "openai", id: "gpt-6", settings: {} },
    { providerID: "mixed", id: "a", settings: { cache: { ttl: "1h" } } },
    { providerID: "mixed", id: "b", settings: { cache: { ttl: "5m" } } },
  ]
  assert.deepEqual(cacheLifetime(models, claude), { ttl: "1h" })
  assert.deepEqual(cacheLifetime(models, { providerID: "openai", id: "gpt-6" }), {}, "none set: the provider's default")
  assert.deepEqual(cacheLifetime(models, { providerID: "anthropic", id: "claude-hidden" }), { ttl: "1h" }, "a hidden model: what its provider's models share")
  assert.equal(cacheLifetime(models, { providerID: "mixed", id: "hidden" }), false, "its provider's models differ: not known")
  assert.equal(cacheLifetime(models, { providerID: "other", id: "x" }), false, "an unlisted provider while some model has a lifetime: not known")
  assert.deepEqual(cacheLifetime([{ providerID: "openai", id: "gpt-6", settings: {} }], { providerID: "other", id: "x" }), {}, "no model has one: none")
  assert.equal(cacheLifetime(models, undefined), false)
  const variant = [{ providerID: "anthropic", id: "claude-sonnet-5-5", settings: {}, variants: [{ id: "deep", settings: { cache: { ttl: "1h" } } }] }]
  assert.deepEqual(cacheLifetime(variant, { ...claude, variant: "deep" } as never), {}, "OpenCode ignores cache settings on variants")
})

test("lifetimes: read from the catalog at each request; the last catalog read is kept for when reading fails", async () => {
  let ttl = "1h", fail = false, calls = 0
  const lookup = lifetimes(async () => { calls++; if (fail) throw new Error("offline"); return { data: [{ ...claude, settings: { cache: { ttl } } }] } })
  assert.deepEqual(await lookup(claude), { ttl: "1h" })
  ttl = "5m"
  assert.deepEqual(await lookup(claude), { ttl: "5m" }, "a changed setting applies to the next request")
  fail = true
  assert.deepEqual(await lookup(claude), { ttl: "5m" })
  assert.equal(await lookup(undefined), false)
  assert.equal(calls, 3)
  assert.equal(await lifetimes(async () => { throw new Error("offline") })(claude), false, "never read: not known")
  assert.deepEqual(await lifetimes(async () => [])(claude), {}, "a plain array works too")
})

test("appendTail: the pin carries the lifetime; no pin when it is not known; one pin for several tails", () => {
  const hour = conversation()
  appendTail(hour, ["notes"], claude.id, { ttl: "1h" })
  assert.deepEqual(hour[2].content[0].cache, { type: "ephemeral", ttl: "1h" })
  assert.equal(hour.at(-1).role, "system")
  const none = conversation()
  appendTail(none, ["notes"], claude.id, {})
  assert.deepEqual(none[2].content[0].cache, { type: "ephemeral" })
  const unknown = conversation()
  appendTail(unknown, ["notes"], claude.id, false)
  assert.equal(unknown[2].content[0].cache, undefined, "OpenCode's own breakpoints only")
  assert.match(unknown.at(-1).content[0].text, /notes/, "the tail is still added")
  const twice = conversation()
  appendTail(twice, ["notes"], claude.id, { ttl: "1h" })
  appendTail(twice, ["pods"], claude.id, { ttl: "1h" })
  assert.equal(twice.length, 5)
  assert.deepEqual(twice.slice(0, 3).map(message => message.content[0].cache), [undefined, undefined, { type: "ephemeral", ttl: "1h" }])
  const gemini = conversation()
  pinCache(gemini, "google/gemini-3-pro", "1h")
  assert.equal(gemini[2].content[0].cache, undefined, "Gemini writes a cache entry per breakpoint: no pin")
  const empty: unknown[] = []
  appendTail(empty, [], claude.id, { ttl: "1h" })
  assert.deepEqual(empty, [])
})
