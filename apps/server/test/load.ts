/**
 * Real clients with real encryption, talking in pairs. Run it against a server you own:
 *   node scripts/dev.ts --built
 *   node apps/server/test/load.ts http://localhost:4610 20 15
 */
import { MemoryStore, WhisprClient } from "@whispr/sdk"

const [url = "http://localhost:4610", pairs = "20", seconds = "15"] = process.argv.slice(2)
const origin = new URL(url).origin
const run = Date.now().toString(36)

async function person(index: number) {
  let cookie = ""
  const client = new WhisprClient(
    {
      url: origin,
      fetch: async (input, init) => {
        const headers = new Headers(init?.headers)
        headers.set("origin", origin)
        if (cookie) headers.set("cookie", cookie)
        const response = await fetch(input, { ...init, headers })
        for (const value of response.headers.getSetCookie()) cookie = value.split(";")[0]!
        return response
      },
      openSocket: (address) => new WebSocket(address, { headers: { cookie, origin } } as never),
    },
    new MemoryStore(),
  )
  const username = `load_${run}_${index}`
  await client.register(
    { username, displayName: username, password: "only for load tests" },
    "Load",
  )
  client.start()
  return client
}

const times: number[] = []
let sent = 0
const people = await Promise.all(Array.from({ length: Number(pairs) * 2 }, (_, i) => person(i)))
const rooms: { from: WhisprClient; id: string }[] = []
for (let i = 0; i < people.length; i += 2) {
  const [from, to] = [people[i]!, people[i + 1]!]
  const id = await from.open({ kind: "dm", userId: to.me!.id })
  while (!to.conversations.get(id)?.ready) await new Promise((resolve) => setTimeout(resolve, 20))
  await to.api.accept(id)
  to.on("incoming", ({ message }) => times.push(performance.now() - Number(message.body)))
  rooms.push({ from, id })
}
console.log(`${people.length} people connected, sending for ${seconds} s`)

const until = performance.now() + Number(seconds) * 1000
await Promise.all(
  rooms.map(async ({ from, id }) => {
    while (performance.now() < until) {
      sent++
      await from.sendText(id, String(performance.now()))
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
  }),
)
const deadline = performance.now() + 10_000
while (times.length < sent && performance.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 50))
}
times.sort((a, b) => a - b)
const at = (share: number) => Math.round(times[Math.floor(times.length * share)] ?? NaN)
console.log(
  `sent ${sent}, delivered ${times.length}, ${(sent / Number(seconds)).toFixed(1)} per second`,
)
console.log(`send to decrypted: median ${at(0.5)} ms, p95 ${at(0.95)} ms, p99 ${at(0.99)} ms`)
process.exit(times.length === sent ? 0 : 1)
