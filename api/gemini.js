// Vercel serverless proxy for the Growth Center analyst when deployed outside claude.ai.
// Set GEMINI_API_KEY (and optionally GEMINI_MODEL) in the Vercel project settings. The key never reaches the browser.
export default async function handler(req, res) {
  if (req.method === 'GET') return res.status(process.env.GEMINI_API_KEY ? 200 : 503).json({ ok: !!process.env.GEMINI_API_KEY });
  if (req.method !== 'POST') return res.status(405).end();
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(503).json({ error: { message: 'GEMINI_API_KEY is not set on the server' } });
  const model = String(req.query.model || process.env.GEMINI_MODEL || 'gemini-2.5-flash').replace(/[^a-z0-9.\-]/gi, '');
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req.body)
  });
  const j = await r.json();
  res.status(r.status).json(j);
}
