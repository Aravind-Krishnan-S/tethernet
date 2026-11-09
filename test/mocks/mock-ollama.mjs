// A stand-in for Ollama's HTTP API, just enough for Tether's AI sharing tests.
import http from 'node:http';

const [port, label, ...models] = process.argv.slice(2);
const seen = [];

http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  seen.push(`${req.method} ${path}`);
  const json = (o, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (path === '/__seen') return json(seen);
  if (path === '/api/version') return json({ version: '0.0.0-mock' });
  if (path === '/api/tags') return json({ models: models.map((n) => ({ name: n, size: 2_000_000_000, details: { family: 'llama', parameter_size: '3B', quantization_level: 'Q4_K_M' } })) });
  if (path === '/api/ps') return json({ models: [] });
  if (path === '/v1/models') return json({ object: 'list', data: models.map((id) => ({ id, object: 'model' })) });

  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    let body = {};
    try { body = JSON.parse(raw); } catch {}
    if (!models.includes(body.model) && path.startsWith('/v1/')) return json({ error: { message: `model ${body.model} not found` } }, 404);
    const last = body.messages?.[body.messages.length - 1]?.content || '';
    if (path === '/v1/embeddings') return json({ object: 'list', data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2, 0.3] }], model: body.model, label });
    if (path === '/v1/chat/completions') {
      const words = `mock reply from ${label}: ${last}`.split(' ');
      if (!body.stream) return json({ id: 'x', object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content: words.join(' ') }, finish_reason: 'stop' }] });
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const slow = /slow/.test(last);
      const out = slow ? Array.from({ length: 200 }, (_, i) => `tok${i}`) : words;
      let i = 0, closed = false;
      res.on('close', () => { if (i < out.length) seen.push('ABORTED mid-stream'); closed = true; });
      const tick = () => {
        if (closed) return;
        if (i >= out.length) { res.write('data: [DONE]\n\n'); return res.end(); }
        res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: out[i++] + ' ' } }] })}\n\n`);
        setTimeout(tick, slow ? 60 : 5);
      };
      return tick();
    }
    json({ error: { message: 'not found' } }, 404);
  });
}).listen(Number(port), '127.0.0.1', () => console.log(`mock ${label} on ${port}`));
