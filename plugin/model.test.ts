import { test } from "node:test"
import assert from "node:assert/strict"
import { classifyAction, classifyRest, defaultEffect, normalizeAccount, podAlias } from "./model.js"
import { renderPodConfig, sshState, sshTip } from "./podssh.js"
import { publicKeyOf } from "./service.js"
import { inventory, runningLine } from "./tools.js"

test("accounts: defaults and validation", () => {
  assert.deepEqual(normalizeAccount({ id: "team", team: "ASI R&D Team" }, new Date(0)), { id: "team", auth: "browser", team: "ASI R&D Team", updatedAt: "1970-01-01T00:00:00.000Z" })
  assert.equal(normalizeAccount({ id: "k", auth: "apikey" }).auth, "apikey")
  assert.throws(() => normalizeAccount({ id: "k", auth: "password" }), /auth/)
  assert.throws(() => normalizeAccount({ id: "k", key: "rpa_x" }), /Unknown account field/)
})

test("actions: costs, deletes and admin are separated from reads and edits", () => {
  const ro = { readOnlyHint: true }
  const cases: [string, object, Record<string, unknown>, string][] = [
    ["list-pods", ro, {}, "pods-read"], ["get-capacity", ro, {}, "pods-read"], ["stream-pod-logs", ro, {}, "pods-read"],
    ["create-pod", {}, {}, "pods-spend"], ["create-cluster", {}, {}, "pods-spend"], ["update-pod", {}, {}, "pods-write"],
    ["pod-action", {}, { id: "p", body: { action: "start" } }, "pods-spend"], ["pod-action", {}, { id: "p", body: { action: "stop" } }, "pods-write"],
    ["pod-action", {}, { id: "p", body: { action: "terminate" } }, "pods-delete"], ["delete-pod", {}, {}, "pods-delete"],
    ["create-endpoint", {}, {}, "serverless-spend"], ["deploy-hub-repo", {}, {}, "serverless-spend"], ["run-endpoint", {}, {}, "serverless-write"],
    ["purge-endpoint-queue", {}, {}, "serverless-delete"], ["create-network-volume", {}, {}, "storage-spend"], ["delete-network-volume", {}, {}, "storage-delete"],
    ["list-registries", ro, {}, "account-read"], ["create-template", {}, {}, "account-write"], ["update-ssh-keys", {}, {}, "account-admin"],
    ["create-organization-invite", {}, {}, "account-admin"], ["list-billing", ro, {}, "account-read"],
    ["search-docs", ro, {}, "other-read"], ["describe-tool", ro, {}, "other-read"], ["report_feedback", {}, {}, "other-write"], ["brand-new-thing", {}, {}, "other-write"],
  ]
  for (const [name, annotations, args, expected] of cases) assert.equal(classifyAction(name, annotations, args), expected, name)
  assert.equal(classifyRest("GET", "/v2/pods"), "pods-read")
  assert.equal(classifyRest("POST", "/v2/pods"), "pods-spend")
  assert.equal(classifyRest("POST", "/v2/pods/abc/action", { action: "start" }), "pods-spend")
  assert.equal(classifyRest("POST", "/v2/pods/abc/action", { action: "stop" }), "pods-write")
  assert.equal(classifyRest("DELETE", "/v2/network-volumes/x"), "storage-delete")
  assert.equal(classifyRest("PUT", "/v2/user/ssh-keys"), "account-admin")
})

test("defaults: reads, edits and SSH allowed; costs, deletes, admin, unknown writes ask", () => {
  for (const capability of ["pods-read", "pods-write", "ssh", "manage"]) assert.equal(defaultEffect(capability), "allow")
  for (const capability of ["pods-spend", "pods-delete", "serverless-spend", "storage-spend", "account-admin", "other-write", "remove"]) assert.equal(defaultEffect(capability), "ask")
})

test("pod aliases, SSH readiness and config", () => {
  assert.equal(podAlias("team", { id: "abc", name: "S2VLA us_w1" }), "rp-team-s2vla-us-w1")
  assert.equal(podAlias("Team.B", { id: "abc123" }), "rp-team-b-abc123")
  const key = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPluginKeyPluginKeyPluginKeyPluginKey000 oc-runpod:team"
  const direct = { host: "1.2.3.4", port: 15776, username: "root" }
  assert.equal(sshState({ id: "p", status: "EXITED" }, key), "stopped")
  assert.equal(sshState({ id: "p", status: "RUNNING", ports: ["8888/http"], ssh: { direct: null } }, key), "no-port")
  assert.equal(sshState({ id: "p", status: "RUNNING", ports: ["22/tcp"], ssh: { direct: null }, startedAt: new Date(Date.now() - 3_600_000).toISOString() }, key), "no-ip")
  assert.equal(sshState({ id: "p", status: "RUNNING", ports: ["22/tcp"], ssh: { direct: null }, startedAt: new Date().toISOString() }, key), "unknown")
  assert.equal(sshState({ id: "p", status: "RUNNING", ssh: { direct }, env: { PUBLIC_KEY: "ssh-ed25519 OTHER x" } }, key), "no-key")
  assert.equal(sshState({ id: "p", status: "RUNNING", ssh: { direct }, env: { PUBLIC_KEY: `x\n${key}` } }, key), "ready")
  const config = renderPodConfig([{ account: "team", alias: "rp-team-a", pod: { id: "p1" }, state: "ready", ...direct, user: "root" }], { keysDir: "/run/keys", knownHosts: "/data/known_hosts" })
  assert.match(config, /Host rp-team-a\n  HostName 1\.2\.3\.4\n  Port 15776\n  User root\n  IdentityFile \/run\/keys\/team\n  IdentitiesOnly yes/)
  assert.match(config, /HostKeyAlias runpod-p1/)
  assert.match(config, /StrictHostKeyChecking accept-new/)
})

test("public key from a stored private key", async () => {
  const { execFileSync } = await import("node:child_process")
  const { mkdtempSync, readFileSync, rmSync } = await import("node:fs")
  const { join } = await import("node:path")
  const { tmpdir } = await import("node:os")
  const dir = mkdtempSync(join(tmpdir(), "ocrp-key-"))
  try {
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "c", "-f", join(dir, "k")])
    assert.equal(publicKeyOf(readFileSync(join(dir, "k"), "utf8"), "c"), readFileSync(join(dir, "k.pub"), "utf8").trim())
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test("the inventory (tool description) is stable; running pods go in a line at the end of the context", () => {
  const accounts = [{ id: "team", auth: "browser" as const, team: "ASI R&D Team", updatedAt: "" }]
  const discovery = { team: { balance: 4403.81, pods: 28, checkedAt: new Date(Date.now() - 3 * 60_000).toISOString(), running: [{ id: "abc", name: "train-1", status: "RUNNING", costPerHr: 1.79, gpu: "1× NVIDIA H100", startedAt: new Date(Date.now() - 2.5 * 3_600_000).toISOString() }] } }
  const text = inventory(accounts, discovery)
  assert.match(text, /team \(ASI R&D Team\): signed in/)
  assert.equal(text, inventory(accounts, { team: { ...discovery.team, balance: 12, pods: 3, running: [] } }), "balances and pods do not change it")
  assert.match(runningLine(accounts, discovery)!, /^RunPod \(oc-runpod, checked 3 min ago\): 1 pod running, about \$1\.79\/hr in total: train-1 \(team, 1× NVIDIA H100, \$1\.79\/hr, up 2\.5h\)\. Stop the pods you started/)
  assert.equal(runningLine(accounts, { team: { ...discovery.team, running: [] } }), undefined, "nothing running: no line")
})

test("the pod alias tip follows only a command that failed", () => {
  const failed = { output: { exitCode: 255, wallTimeSeconds: 0.1, output: "ssh: Could not resolve hostname rp-team-trainer: nodename nor servname provided" }, content: [{ type: "text", text: "ssh: Could not resolve hostname rp-team-trainer" }] }
  assert.match(sshTip("ssh rp-team-trainer nvidia-smi", failed)!, /Pod aliases only work with the plugin's config/)
  assert.equal(sshTip("rsync -a out/ rp-team-trainer:/workspace/", { ...failed, output: { exitCode: 0, wallTimeSeconds: 2, output: "sent 1,024 bytes (rsync)" } }), undefined, "a command that worked gets no tip")
  assert.equal(sshTip('ssh -F "$RUNPOD_SSH_CONFIG" rp-team-trainer nvidia-smi', failed), undefined, "already uses the plugin's config")
})
