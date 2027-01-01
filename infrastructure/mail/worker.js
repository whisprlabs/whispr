/* global fetch, Response, URL */
/**
 * Hands email that arrives at your domain to your Whispr server. Runs as a Cloudflare Worker behind
 * Email Routing. Set WHISPR_URL and MAIL_SECRET on it. DEPLOYMENT.md has the steps.
 */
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
}
