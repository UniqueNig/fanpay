// FanFi API proxy — a Cloudflare Worker in front of the Render backend.
//
// Why: some Nigerian networks (seen on Airtel) fail to connect to
// *.onrender.com at all, so the website and app can't reach the API. Customers
// connect to Cloudflare instead, and this Worker forwards every request to
// Render unchanged (method, path, query, headers, body) and streams the
// response back, CORS headers included.
//
// Setup (Cloudflare dashboard > Workers & Pages > this worker > Settings):
//   Variables and Secrets:
//     ORIGIN        = https://fanpay-api-iti0.onrender.com   (plain text)
//     PROXY_SECRET  = <same value as PROXY_SECRET on Render> (secret)
// The secret lets the server trust the real client IP sent below, which keeps
// per-customer rate limits and login/signup IP records accurate.

export default {
  async fetch(request, env) {
    const incoming = new URL(request.url);
    const target = new URL(incoming.pathname + incoming.search, env.ORIGIN);

    const headers = new Headers(request.headers);
    // Never let a caller supply these themselves.
    headers.delete("x-fanfi-client-ip");
    headers.delete("x-fanfi-proxy-secret");
    const clientIp = request.headers.get("cf-connecting-ip");
    if (clientIp && env.PROXY_SECRET) {
      headers.set("x-fanfi-client-ip", clientIp);
      headers.set("x-fanfi-proxy-secret", env.PROXY_SECRET);
    }

    const hasBody = !["GET", "HEAD"].includes(request.method);
    return fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      redirect: "manual",
    });
  },
};
