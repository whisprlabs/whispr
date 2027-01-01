/* global fetch, Response, TextEncoder, URL, crypto */
/**
 * Hands email that arrives at your domain to your Whispr server, and sends what the server hands
 * back. Runs as a Cloudflare Worker behind Email Routing. Set WHISPR_URL and MAIL_SECRET on it, and
 * to send email too, a send_email binding named EMAIL. DEPLOYMENT.md has the steps.
 */
const digest = async (text) => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].join()
}

export default {
  async email(message, env) {
    const response = await fetch(new URL("/mail/outside", env.WHISPR_URL), {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.MAIL_SECRET}`,
        "content-type": "message/rfc822",
        "x-mail-to": message.to,
      },
      body: await new Response(message.raw).arrayBuffer(),
    })
    if (response.ok) return
    // Final answers, which the sender hears about. Anything else throws, and the sender tries later.
    if (response.status === 404) return message.setReject("No such mailbox")
    if (response.status === 413) return message.setReject("This mail is too large")
    throw new Error(`Whispr answered ${response.status}`)
  },

  async fetch(request, env) {
    const given = request.headers.get("authorization") ?? ""
    // Digests, so that how long comparing takes says nothing about the secret.
    const ours =
      env.MAIL_SECRET && (await digest(given)) === (await digest(`Bearer ${env.MAIL_SECRET}`))
    if (!ours || request.method !== "POST") return Response.json({}, { status: 401 })
    try {
      const { messageId } = await env.EMAIL.send(await request.json())
      return Response.json({ messageId })
    } catch (error) {
      return Response.json({ code: error.code ?? "unknown" }, { status: 422 })
    }
  },
}
