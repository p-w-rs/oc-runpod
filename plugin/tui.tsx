// oc-runpod in the OpenCode TUI: /runpod opens what Settings > RunPod shows in OpenCode Desktop:
// accounts and teams, browser sign-in or an API key in a masked field, the SSH key, permissions,
// export and import.
import { accountItems, accountSummary, define, newAccountItem, submenu, type Admin } from "./tui-admin.js"
import { inherited, RunpodRpc, type StateView } from "./rpc.js"

const LABELS: Record<string, string> = { read: "read", write: "change", spend: "create/start (costs)", delete: "delete", admin: "admin", ssh: "SSH into pods", manage: "edit account", remove: "remove account" }
const GROUPS: Record<string, readonly string[]> = {
  Pods: ["pods-read", "pods-write", "pods-spend", "pods-delete", "pods-admin", "ssh"],
  Serverless: ["serverless-read", "serverless-write", "serverless-spend", "serverless-delete", "serverless-admin"],
  Storage: ["storage-read", "storage-write", "storage-spend", "storage-delete", "storage-admin"],
  "Templates, keys & billing": ["account-read", "account-write", "account-spend", "account-delete", "account-admin"],
  Other: ["other-read", "other-write", "other-spend", "other-delete", "other-admin"],
  Account: ["manage", "remove"],
}
const labels = Object.fromEntries(Object.values(GROUPS).flat().map(capability => [capability, LABELS[capability.replace(/^(pods|serverless|storage|account|other)-/, "")] ?? capability]))
const money = (value: number) => `$${value.toFixed(2)}`

export default define<StateView>({
  id: "oc-runpod.tui",
  title: "RunPod",
  slash: "runpod",
  description: "RunPod accounts and teams: sign-in, API keys, SSH, permissions",
  rpc: RunpodRpc,
  bundle: true,
  menu: state => [
    ...state.accounts.map(account => submenu(account.id, accountSummary(account, account.team, account.balance !== undefined && `balance ${money(account.balance)}`,
      account.running?.length ? `${account.running.length} pod(s) running` : undefined), "Accounts", () => accountItems(account, {
      signIn: account.auth === "browser", complete: true,
      ...(account.auth === "apikey" && { credential: { method: "setKey", field: "key", title: "the API key", description: "from runpod.io → Settings → API Keys" } }),
      setDefault: true, permissions: { groups: GROUPS, labels }, inherited,
      extra: [
        {
          title: "Team…", description: account.team ?? "personal account",
          run: async (a: Admin) => {
            const team = await a.prompt("Team name (empty: the personal account)", { value: account.team ?? "" })
            if (team !== undefined) await a.try("setTeam", { id: account.id, team: team.trim() || null }, "Saved")
          },
        },
        ...(account.signedIn ? [{ title: "Add the plugin's SSH key to RunPod", description: account.sshKey ? "already added" : "so pods accept ssh", run: (a: Admin) => a.try("registerSshKey", { id: account.id }, "SSH key added") }] : []),
      ],
    }))),
    newAccountItem({ auth: "sign-in (browser or apikey)", team: "team (as in the console's account menu; empty: personal)" }),
  ],
})
