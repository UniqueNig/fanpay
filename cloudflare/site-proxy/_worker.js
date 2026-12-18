// FanFi website on Cloudflare Pages — forwards every request to the Vercel
// deployment and returns the response.
//
// Why: Airtel Nigeria often can't connect to Vercel (or Render) at all, but
// reaches Cloudflare fine. Vercel still builds and hosts the site on every push
// to main, so nothing extra is needed to publish updates; this only changes the
// address customers connect to.
//
// Deploy (from the repo root):
//   npx wrangler@4 pages deploy cloudflare/site-proxy --project-name fanfi --branch main

const ORIGIN = "https://fanfi-ng.vercel.app";

export default {
  async fetch(request) {
    const incoming = new URL(request.url);
    const target = new URL(incoming.pathname + incoming.search, ORIGIN);

    const headers = new Headers(request.headers);
    headers.delete("host");
    // vercel.json sends visitors who open fanfi-ng.vercel.app directly over to
    // the Cloudflare address; this header marks requests coming from here so
    // they aren't redirected back (which would loop).
    headers.set("x-fanfi-via", "cloudflare");

    const res = await fetch(target, {
      method: request.method,
      headers,
      body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
      redirect: "manual",
    });

    // Keep visitors on this address if Vercel ever answers with a redirect to itself.
    const location = res.headers.get("location");
    if (location && location.startsWith(ORIGIN)) {
      const out = new Response(res.body, res);
      out.headers.set("location", incoming.origin + location.slice(ORIGIN.length));
      return out;
    }
    return res;
  },
};
