// oc-runpod in OpenCode Desktop: the RunPod tab of Settings › Accounts (the page itself is shared; see accounts.ts).
import plugin from "@opencode/plugin"
import { setupAccounts } from "./accounts"

export default plugin.defineWindow(ctx => {
  setupAccounts(ctx, { service: "runpod", rpcId: "oc-runpod.admin", title: "RunPod", icon: "server" })
})
