// Stand-ins for OpenAI-compatible local AI servers, each with its own "tell": node mock-provider.mjs <port> <kind> <label> [apiKey] model...
import http from 'node:http';
const [port, kind, label, keyArg, ...rest] = process.argv.slice(2);
const apiKey = keyArg === '-' ? null : keyArg;
const models = rest;
const seen = [];

http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  seen.push(`${req.method} ${path}`);
  const json = (o, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (path === '/__seen') return json(seen);
  if (apiKey && req.headers.authorization !== `Bearer ${apiKey}`) return json({ error: { message: 'invalid api key' } }, 401);
  // each server's own tell
  if (path === '/props') return kind === 'llamacpp' ? json({ default_generation_settings: {} }) : json({}, 404);
  if (path === '/readyz') return kind === 'localai' ? (res.writeHead(200), res.end('OK')) : json({}, 404);
  if (path === '/api/extra/version') return kind === 'koboldcpp' ? json({ result: 'KoboldCpp', version: '1.0' }) : json({}, 404);
  if (path === '/version') return kind === 'vllm' ? json({ version: '0.0-mock' }) : json({}, 404);
  if (path === '/v1/models') return json({ object: 'list', data: models.map((id) => ({ id, object: 'model' })) });

  let raw = ''; req.on('data', (c) => (raw += c));
  req.on('end', () => {
    let b = {}; try { b = JSON.parse(raw); } catch {}
    if (path === '/v1/chat/completions') {
      const last = b.messages?.[b.messages.length - 1]?.content || '';
      return json({ id: 'x', object: 'chat.completion', model: b.model, choices: [{ index: 0, message: { role: 'assistant', content: `reply from ${label} (${kind}): ${last}` }, finish_reason: 'stop' }] });
    }
    if (path === '/v1/embeddings') return json({ object: 'list', data: [{ object: 'embedding', index: 0, embedding: [1, 2, 3] }], model: b.model });
    json({ error: { message: 'not found' } }, 404);
  });
}).listen(Number(port), '127.0.0.1', () => console.log(`mock ${kind} ${label} on ${port}`));
