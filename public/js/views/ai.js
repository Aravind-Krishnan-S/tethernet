import { h, icon, clear, api, toast, busy, ago, bytes, copyText, store } from '../lib.js';
import { createModels } from './models.js';

const TABS = [['chat', 'Chat'], ['sharing', 'Sharing'], ['grid', 'Big models'], ['models', 'Models'], ['connect', 'Connect']];

const PROVIDER = { ollama: 'Ollama', lmstudio: 'LM Studio', llamacpp: 'llama.cpp', koboldcpp: 'KoboldCpp', jan: 'Jan', vllm: 'vLLM', textgen: 'text-generation-webui / TabbyAPI', gpt4all: 'GPT4All', localai: 'LocalAI', openai: 'OpenAI-compatible server' };
const providerName = (k) => PROVIDER[k] || k;

export function mount(main) {
  let tab = store.get('aiTab', 'chat');
  let st = null;
  let alive = true;
  let models = [];
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'AI section' });
  const segBtns = TABS.map(([k, label]) => h('button', { 'aria-pressed': String(k === tab), onclick: () => { tab = k; store.set('aiTab', k); apply(); } }, label));
  seg.append(...segBtns);

  const modelsUi = createModels();
  const chatEl = h('div'), sharingEl = h('div'), gridEl = h('div'), modelsEl = modelsUi.el, connectEl = h('div');
  main.append(h('div', { class: 'view' },
    h('div', { class: 'view-head' }, h('div', null, h('h1', null, 'AI'),
      h('div', { class: 'sub' }, h('span', null, 'Use the AI models running on your devices, from any of your devices.'))), h('div', { class: 'actions' }, seg)),
    chatEl, sharingEl, gridEl, modelsEl, connectEl));

  function apply() {
    segBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(TABS[i][0] === tab)));
    chatEl.hidden = tab !== 'chat'; sharingEl.hidden = tab !== 'sharing'; gridEl.hidden = tab !== 'grid'; modelsEl.hidden = tab !== 'models'; connectEl.hidden = tab !== 'connect';
    if (tab === 'models') modelsUi.activate();
    if (tab === 'grid') refreshGrid();
  }

  // ---------------- chat ----------------

  const history = []; // { role, content }
  let controller = null;
  const modelSel = h('select', { class: 'input', 'aria-label': 'Model' });
  const deviceSel = h('select', { class: 'input', 'aria-label': 'Run on' });
  const log = h('div', { class: 'chat-log', role: 'log', 'aria-live': 'polite' });
  const input = h('textarea', { class: 'input', rows: 1, placeholder: 'Message', 'aria-label': 'Message', style: { minHeight: '44px', padding: '10px 12px', resize: 'none', maxHeight: '160px' } });
  const sendBtn = h('button', { class: 'btn primary', type: 'button' }, icon('send'), 'Send');
  const stopBtn = h('button', { class: 'btn', type: 'button', hidden: true, onclick: () => controller?.abort() }, icon('square', 'sm'), 'Stop');
  const emptyEl = h('div', { class: 'empty' });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(160, input.scrollHeight) + 'px'; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  sendBtn.onclick = send;
  modelSel.addEventListener('change', () => { store.set('aiModel', modelSel.value); fillDevices(); });

  chatEl.append(h('section', { class: 'panel chat' },
    h('div', { class: 'panel-head' },
      h('div', { class: 'chat-pick' }, h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Model'), modelSel), h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Run on'), deviceSel)),
      h('button', { class: 'btn ghost sm', onclick: () => { controller?.abort(); history.length = 0; clear(log); renderEmpty(); } }, 'New chat')),
    emptyEl, log,
    h('div', { class: 'chat-input' }, input, h('div', { class: 'chat-btns' }, stopBtn, sendBtn))));

  function renderEmpty() {
    const none = !models.length;
    emptyEl.hidden = !none && history.length > 0;
    if (emptyEl.hidden) return;
    clear(emptyEl, icon('bot', 'lg'),
      h('strong', null, none ? 'No models are being shared yet' : 'Ask anything'),
      h('p', null, none
        ? 'Turn on sharing for a device that has a model, under Sharing. Install Ollama on a device and pull a model, and Tethernet finds it.'
        : 'The answer is generated on the device you choose, or on whichever shared device is least busy.'),
      none && h('button', { class: 'btn', onclick: () => { tab = 'sharing'; apply(); } }, 'Go to Sharing'));
  }

  function fillModels() {
    const keep = modelSel.value || store.get('aiModel', '');
    // Embedding models can't chat, so they stay out of this list (they're still available over the API).
    const chatModels = models.filter((m) => m.tether_type !== 'embedding');
    clear(modelSel, chatModels.map((m) => h('option', { value: m.id }, m.id)));
    if (chatModels.some((m) => m.id === keep)) modelSel.value = keep;
    fillDevices();
    sendBtn.disabled = !models.length;
    renderEmpty();
  }
  function fillDevices() {
    const m = models.find((x) => x.id === modelSel.value);
    const keep = deviceSel.value;
    clear(deviceSel, h('option', { value: '' }, m && m.tether_devices.length > 1 ? 'Any (least busy)' : 'Any'), (m?.tether_devices || []).map((d) => h('option', { value: d }, d)));
    if ([...deviceSel.options].some((o) => o.value === keep)) deviceSel.value = keep;
  }

  function addMsg(role, text, meta) {
    const body = h('div', { class: 'msg-body' }, text);
    const el = h('div', { class: `msg ${role}` }, h('div', { class: 'msg-who' }, role === 'user' ? 'You' : 'AI', meta && h('span', { class: 'muted' }, ` · ${meta}`)), body);
    log.append(el);
    log.scrollTop = log.scrollHeight;
    return { el, body };
  }

  async function send() {
    const text = input.value.trim();
    if (!text || controller || !modelSel.value) return;
    input.value = ''; input.style.height = 'auto';
    history.push({ role: 'user', content: text });
    addMsg('user', text);
    renderEmpty();
    const model = modelSel.value + (deviceSel.value ? `@${deviceSel.value}` : '');
    const msg = addMsg('assistant', '…');
    msg.el.classList.add('pending');
    controller = new AbortController();
    sendBtn.hidden = true; stopBtn.hidden = false;
    let acc = '';
    try {
      const res = await fetch('/v1/chat/completions', { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model, stream: true, messages: history }) });
      if (!res.ok) { let m = `Request failed (${res.status})`; try { m = (await res.json()).error.message; } catch {} throw new Error(m); }
      const device = res.headers.get('x-tether-device');
      if (device) msg.el.querySelector('.msg-who').append(h('span', { class: 'muted' }, ` · ${device}`));
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split('\n'); buf = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const d = line.slice(6).trim();
          if (d === '[DONE]') continue;
          try {
            const j = JSON.parse(d);
            if (j.error) throw new Error(j.error.message);
            const piece = j.choices?.[0]?.delta?.content;
            if (piece) { acc += piece; msg.body.textContent = acc; log.scrollTop = log.scrollHeight; }
          } catch (e) { if (e.message && !(e instanceof SyntaxError)) throw e; }
        }
      }
      if (!acc) msg.body.textContent = '(The model returned nothing.)';
      history.push({ role: 'assistant', content: acc });
    } catch (e) {
      if (e.name === 'AbortError') { msg.body.textContent = acc ? acc + ' …(stopped)' : '(stopped)'; if (acc) history.push({ role: 'assistant', content: acc }); else history.pop(); }
      else { msg.el.classList.add('error'); msg.body.textContent = e.message; history.pop(); }
    } finally {
      msg.el.classList.remove('pending');
      controller = null; sendBtn.hidden = false; stopBtn.hidden = true; input.focus();
    }
  }

  // ---------------- sharing ----------------

  const switchEl = (checked, onchange, label, disabled = false) => {
    const box = h('input', { type: 'checkbox', checked, disabled, 'aria-label': label });
    box.onchange = () => onchange(box.checked, box);
    return h('label', { class: 'switch' }, box, h('span', null, label));
  };

  let sharingKey = '';
  function renderSharing() {
    // Re-render only when the data changed, so a tap on a switch isn't lost to a refresh.
    const key = JSON.stringify(st.devices.map((d) => [d.id, d.online, d.enabled, d.optedIn, d.active, d.served, d.engines]));
    if (key === sharingKey) return;
    sharingKey = key;
    if (!st.devices.length) { clear(sharingEl, h('div', { class: 'empty' }, h('p', null, 'No devices yet. Add one in Hub.'))); return; }
    clear(sharingEl, h('div', { style: { display: 'grid', gap: '16px' } }, st.devices.map(deviceCard)));
  }

  function deviceCard(d) {
    const hasModels = d.engines.some((e) => e.models.length);
    let note = null;
    if (!d.online) note = 'Offline.';
    else if (!d.optedIn) note = 'This device hasn’t agreed to share AI. Start its worker with --share-ai (the device’s owner decides).';
    else if (!d.engines.length) note = 'No AI engine found on this device. Install Ollama (ollama.com), pull a model, and Tethernet finds it within about 20 seconds.';
    else if (!hasModels) note = 'An engine is running but has no models. Pull one (for example `ollama pull llama3.2`).';

    const toggle = switchEl(d.enabled, async (on, box) => {
      try { await api('/api/ai/device', { id: d.id, enabled: on }); toast(on ? `Sharing ${d.name}’s AI` : `Stopped sharing ${d.name}’s AI`); refresh(); }
      catch (e) { box.checked = !on; toast(e.message, { error: true }); }
    }, d.enabled ? 'Sharing' : 'Not sharing', !d.online || !d.optedIn || !hasModels);

    const stats = [d.active ? `${d.active} running` : null, d.served ? `${d.served} answered` : null, d.avgMs ? `${(d.avgMs / 1000).toFixed(1)} s average` : null].filter(Boolean).join(' · ');
    return h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', null, h('span', { class: `dot ${d.online ? 'on' : 'off'}`, style: { marginRight: '8px' } }), d.name), stats && h('p', null, stats)), toggle),
      note && h('div', { class: 'panel-body' }, h('p', { class: 'muted', style: { fontSize: '14px' } }, note)),
      d.engines.map((e) => h('div', { class: 'engine' },
        h('div', { class: 'engine-head' }, h('strong', null, providerName(e.kind)),
          e.version && h('span', { class: 'muted' }, ` ${e.version}`), h('span', { class: 'muted' }, ` · ${e.models.length} model${e.models.length === 1 ? '' : 's'}`)),
        h('div', { class: 'list' }, e.models.map((m) => h('div', { class: 'list-row model-row' },
          h('div', { class: 'main-btn', style: { cursor: 'default' } }, icon('bot'),
            h('span', { class: 'txt' }, h('strong', null, m.id, e.loaded?.includes(m.id) && h('span', { class: 'badge', style: { marginLeft: '8px' } }, 'In memory')),
              h('span', null, [m.type === 'embedding' ? 'Embedding model' : null, m.params, m.quant, m.size && bytes(m.size)].filter(Boolean).join(' · ') || 'Model'))),
          switchEl(m.enabled, async (on, box) => {
            try { await api('/api/ai/model', { id: d.id, model: m.id, enabled: on }); refresh(); } catch (er) { box.checked = !on; toast(er.message, { error: true }); }
          }, 'Share', !d.enabled)))))));
  }

  // ---------------- big models (grid) ----------------
  // One model spread over several devices' memory: llama-server on the hub, llama.cpp's rpc-server on each helper.

  let gv = null;
  const GB = 1024 ** 3;
  const gb = (n) => `${(n / GB).toFixed(n < 10 * GB ? 1 : 0)} GB`;
  const picked = new Set(store.get('gridDevices', []));
  const dirInput = h('input', { class: 'input', placeholder: 'C:\\llama.cpp', 'aria-label': 'llama.cpp folder', spellcheck: 'false' });
  const dirBtn = h('button', { class: 'btn sm' }, 'Save');
  const gModel = h('select', { class: 'input', 'aria-label': 'Model file' });
  const gCtx = h('select', { class: 'input', 'aria-label': 'Context length' }, [2048, 4096, 8192, 16384, 32768].map((n) => h('option', { value: n }, `${n.toLocaleString()} tokens`)));
  gCtx.value = String(store.get('gridCtx', 8192));
  const startBtn = h('button', { class: 'btn primary' }, icon('play', 'sm'), 'Start');
  const stopGridBtn = h('button', { class: 'btn' }, icon('square', 'sm'), 'Stop');
  const devList = h('div', { class: 'list' });
  const fitEl = h('div', { class: 'grid-fit' });
  const sessionEl = h('div'), setupEl = h('div'), helpEl = h('div');
  const runPanel = h('section', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('div', null, h('h2', null, 'Run a model too big for one device'),
      h('p', null, 'Its layers are spread over the memory of the devices you pick. The hub runs it and every app sees it as one model.'))),
    h('div', { class: 'panel-body', style: { display: 'grid', gap: '12px' } },
      h('div', { class: 'chat-pick' }, h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Model'), gModel), h('label', { class: 'field' }, h('span', { class: 'lbl' }, 'Context'), gCtx)),
      h('div', { class: 'lbl' }, 'Devices that lend memory'), devList, fitEl,
      h('div', null, startBtn)));
  clear(gridEl, h('div', { style: { display: 'grid', gap: '16px' } }, sessionEl, setupEl, runPanel, helpEl));

  gModel.addEventListener('change', () => { store.set('gridModel', gModel.value); renderFit(); });
  gCtx.addEventListener('change', () => { store.set('gridCtx', Number(gCtx.value)); renderFit(); });
  dirBtn.onclick = busy(dirBtn, async () => { gv = await api('/api/grid/llama', { dir: dirInput.value }); toast('llama.cpp folder saved'); renderGrid(true); });
  startBtn.onclick = busy(startBtn, async () => {
    gv = await api('/api/grid/start', { model: gModel.value, devices: [...picked].filter((id) => gv.devices.some((d) => d.id === id && d.capable)), ctx: Number(gCtx.value) });
    renderGrid(true);
  });
  stopGridBtn.onclick = busy(stopGridBtn, async () => { gv = await api('/api/grid/stop', {}); toast('Grid model stopped; devices released their memory'); renderGrid(true); });

  /** Rough need: the weights plus ~10% for buffers, plus the context's working memory. */
  const need = () => {
    const m = gv?.models.find((x) => x.id === gModel.value);
    return m ? m.size * 1.1 + Number(gCtx.value) * 0.12 * 1024 * 1024 : 0;
  };
  function renderFit() {
    if (!gv) return;
    const have = gv.hubGpu + gv.devices.filter((d) => d.capable && picked.has(d.id)).reduce((a, d) => a + d.lend, 0);
    const n = need();
    const ok = have >= n;
    clear(fitEl, n ? h('div', { class: `notice ${ok ? '' : 'warn'}` }, icon(ok ? 'check' : 'triangle-alert'), h('div', { class: 'grow' },
      h('strong', null, ok ? `Should fit: about ${gb(n)} needed, ${gb(have)} available` : `Probably too big: about ${gb(n)} needed, ${gb(have)} available`),
      h('span', null, ok ? 'llama.cpp gives each device a share that matches its free memory.' : 'Pick more devices, a shorter context, or a smaller version (quantization) of the model.'),
      h('div', { class: 'fitbar', role: 'img', 'aria-label': `${Math.round((have / n) * 100)}% of the needed memory` }, h('span', { style: { width: `${Math.min(100, (have / n) * 100)}%` } })))) : null);
    startBtn.disabled = !gv.llama.server || !gModel.value;
  }

  let gridKey = '';
  function renderGrid(force = false) {
    if (!gv) return;
    const key = JSON.stringify([gv.llama, gv.models.map((m) => m.id), gv.devices.map((d) => [d.id, d.capable, Math.round(d.lend / GB)]), gv.session]);
    if (key === gridKey && !force) return;
    gridKey = key;
    const s = gv.session;
    const running = s && !['failed', 'stopped'].includes(s.status);

    // llama.cpp on the hub
    if (document.activeElement !== dirInput) dirInput.value = gv.llama.dir || '';
    dirInput.disabled = dirBtn.disabled = gv.llama.fromEnv || !!running;
    clear(setupEl, !gv.llama.server || !gv.llama.rpc ? h('section', { class: 'panel' },
      h('div', { class: 'panel-head' }, h('div', null, h('h2', null, 'Set up llama.cpp on the hub'),
        h('p', null, 'Download llama.cpp from github.com/ggml-org/llama.cpp/releases (on Windows with an NVIDIA GPU: the win-cuda zip plus the cudart zip; otherwise the vulkan or cpu zip), unzip it, and give its folder here.'))),
      h('div', { class: 'panel-body', style: { display: 'flex', gap: '8px' } }, dirInput, dirBtn)) : null);

    // the running model
    if (s) {
      const label = { starting: 'Starting helpers', loading: 'Loading the model', ready: 'Running', failed: 'Failed', stopped: 'Stopped' }[s.status] || s.status;
      clear(sessionEl, h('section', { class: 'panel' },
        h('div', { class: 'panel-head' },
          h('div', null, h('h2', null, h('span', { class: `dot ${s.status === 'ready' ? 'on' : s.status === 'failed' ? 'bad' : 'off'}`, style: { marginRight: '8px' } }), s.model),
            h('p', null, [label, gb(s.size), `${s.ctx.toLocaleString()} tokens`, s.served ? `${s.served} answered` : null, s.status === 'ready' ? `as ${s.alias}` : null].filter(Boolean).join(' · '))),
          running ? stopGridBtn : null),
        h('div', { class: 'panel-body', style: { display: 'grid', gap: '10px' } },
          s.error && h('div', { class: 'notice warn' }, icon('circle-alert'), h('div', { class: 'grow' }, h('strong', null, 'It stopped'), h('span', null, s.error))),
          s.status === 'loading' && h('p', { class: 'muted' }, 'The first time, each helper is sent its share of the model over the network; that can take a few minutes. Helpers keep a copy, so later starts are quicker.'),
          s.status === 'ready' && h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            h('button', { class: 'btn sm', onclick: () => { modelSel.value = s.alias; store.set('aiModel', s.alias); fillDevices(); tab = 'chat'; store.set('aiTab', 'chat'); apply(); input.focus(); } }, icon('send', 'sm'), 'Chat with it'),
            h('button', { class: 'btn ghost sm', onclick: () => copyText(s.alias) }, icon('copy', 'sm'), 'Copy model name')),
          h('div', { class: 'list' }, h('div', { class: 'list-row' }, h('div', { class: 'main-btn', style: { cursor: 'default' } }, icon('cpu'),
            h('span', { class: 'txt' }, h('strong', null, 'Hub GPU'), h('span', null, 'Used directly by llama-server')))),
          s.members.map((m) => h('div', { class: 'list-row' }, h('div', { class: 'main-btn', style: { cursor: 'default' } }, icon(m.local ? 'memory-stick' : 'laptop'),
            h('span', { class: 'txt' }, h('strong', null, m.name), h('span', null, m.error || [m.local ? 'Hub memory' : null, { ready: 'Lending memory', starting: 'Starting', waiting: 'Waiting for its worker', failed: 'Failed' }[m.state] || m.state, m.conns ? 'connected' : null].filter(Boolean).join(' · '))))))),
          s.log.length ? h('details', null, h('summary', null, 'llama.cpp log'), h('pre', { class: 'grid-log' }, s.log.join('\n'))) : null)));
    } else clear(sessionEl);

    runPanel.hidden = !!running;
    // model choices
    const keepModel = gModel.value || store.get('gridModel', '');
    clear(gModel, gv.models.length ? gv.models.map((m) => h('option', { value: m.id }, `${m.name} · ${gb(m.size)} · ${m.source}`)) : h('option', { value: '' }, 'No model files found on the hub'));
    if (gv.models.some((m) => m.id === keepModel)) gModel.value = keepModel;
    else if (gv.models.length) gModel.value = [...gv.models].sort((a, b) => b.size - a.size)[0].id;
    // devices
    clear(devList, gv.devices.map((d) => {
      const box = h('input', { type: 'checkbox', checked: d.capable && picked.has(d.id), disabled: !d.capable, 'aria-label': `Use ${d.name}` });
      box.onchange = () => { box.checked ? picked.add(d.id) : picked.delete(d.id); store.set('gridDevices', [...picked]); renderFit(); };
      const what = d.capable ? `Can lend about ${gb(d.lend)} of ${d.lendKind === 'gpu' ? 'GPU memory' : 'RAM'}${d.local ? ' (its GPU is used anyway)' : ''}` : d.why;
      return h('label', { class: 'list-row', style: { cursor: d.capable ? 'pointer' : 'default' } }, h('div', { class: 'main-btn', style: { cursor: 'inherit' } }, box,
        h('span', { class: 'txt' }, h('strong', null, d.name), h('span', null, what))));
    }));
    if (!gv.devices.length) clear(devList, h('p', { class: 'muted' }, 'No devices online.'));
    renderFit();

    clear(helpEl, h('details', { class: 'panel', style: { padding: '14px 16px' } },
      h('summary', null, h('strong', null, 'Add another device')),
      h('div', { style: { display: 'grid', gap: '8px', marginTop: '10px', fontSize: '14px' } },
        h('p', null, '1. Put the same llama.cpp release on that device (the versions must match: this hub has build ' + (gv.llama.build || '?') + ').'),
        h('p', null, '2. Start its Tethernet worker with --share-grid --llama-dir <that folder> (Node 22 or newer). It only lends memory while you run a model from here.'),
        h('p', { class: 'muted' }, 'Nothing is opened to the network: llama.cpp listens only on that device, and the hub reaches it through the worker’s own signed-in connection. A wired or fast Wi-Fi link makes answers quicker; each extra device adds a little delay per word.'))));
  }

  async function refreshGrid() {
    try { gv = await api('/api/grid'); } catch { return; }
    if (alive) renderGrid();
  }

  // ---------------- connect ----------------

  const keyName = h('input', { class: 'input', placeholder: 'Name, e.g. Open WebUI', 'aria-label': 'Key name', maxlength: 60 });
  const makeBtn = h('button', { class: 'btn primary sm' }, 'Create key');
  const newKeyEl = h('div');
  makeBtn.onclick = busy(makeBtn, async () => {
    if (!keyName.value.trim()) { keyName.focus(); throw new Error('Give the key a name.'); }
    const k = await api('/api/ai/keys', { name: keyName.value });
    keyName.value = '';
    clear(newKeyEl, h('div', { class: 'notice' }, icon('key-round'), h('div', { class: 'grow' }, h('strong', null, 'Copy this key now'), h('span', null, 'It’s shown once.'),
      h('div', { class: 'codeblock' }, h('div', { class: 'cb-head' }, h('span', null, 'API key'), h('button', { class: 'copy', 'aria-label': 'Copy key', onclick: () => copyText(k.key) }, icon('copy', 'sm'))), h('pre', null, k.key)))));
    refresh();
  });

  let connectKey = '';
  function renderConnect() {
    const key = JSON.stringify([st.keys, st.usage, st.models.length]);
    if (key === connectKey) return;
    connectKey = key;
    const base = `${location.origin}/v1`;
    const first = st.models[0]?.id || 'llama3.2:3b';
    const curl = `curl ${base}/chat/completions \\\n  -H "Authorization: Bearer YOUR_KEY" -H "Content-Type: application/json" \\\n  -d '{"model": "${first}", "messages": [{"role": "user", "content": "Hello"}]}'`;
    const block = (label, text) => h('div', { class: 'codeblock' }, h('div', { class: 'cb-head' }, h('span', null, label), h('button', { class: 'copy', 'aria-label': `Copy ${label}`, onclick: () => copyText(text) }, icon('copy', 'sm'))), h('pre', null, text));

    clear(connectEl, h('div', { style: { display: 'grid', gap: '16px' } },
      h('section', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('div', null, h('h2', null, 'Use it from other apps'), h('p', null, 'Any app that speaks the OpenAI API (Open WebUI, Continue, scripts) can use the shared models. Add the address and a key.'))),
        h('div', { class: 'panel-body', style: { display: 'grid', gap: '10px' } }, block('Address', base), block('Example', curl),
          h('p', { class: 'muted', style: { fontSize: '13px' } }, 'To use one specific device, add it to the model name (for example llama3.2:3b@phone-sim) or send an X-Tether-Device header. Shared models: ' + (st.models.map((m) => m.id).join(', ') || 'none yet') + '.'))),
      h('section', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', null, 'API keys')),
        h('div', { class: 'panel-body', style: { display: 'grid', gap: '10px' } },
          h('div', { style: { display: 'flex', gap: '8px' } }, keyName, makeBtn), newKeyEl),
        st.keys.length ? h('div', { class: 'list' }, st.keys.map((k) => {
          const rv = h('button', { class: 'btn ghost sm', 'aria-label': `Revoke ${k.name}` }, 'Revoke');
          rv.onclick = async () => { if (!confirm(`Revoke “${k.name}”? Apps using it will stop working.`)) return; try { await api('/api/ai/keys/revoke', { id: k.id }); refresh(); } catch (e) { toast(e.message, { error: true }); } };
          return h('div', { class: 'list-row' }, h('div', { class: 'main-btn', style: { cursor: 'default' } }, icon('key-round'),
            h('span', { class: 'txt' }, h('strong', null, k.name), h('span', null, `Created ${ago(k.created)} · ${k.last_used ? `used ${ago(k.last_used)}` : 'never used'}`))), rv);
        })) : h('div', { class: 'empty', style: { paddingTop: 0 } }, h('p', null, 'No keys yet.'))),
      h('section', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('h2', null, 'Recent requests')),
        st.usage.length ? h('div', { style: { overflowX: 'auto' } }, h('table', { class: 'table' },
          h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'From'), h('th', null, 'Model'), h('th', null, 'Device'), h('th', { class: 'r' }, 'Time'), h('th', { class: 'r' }, 'Result'))),
          h('tbody', null, st.usage.map((u) => h('tr', null, h('td', null, ago(u.ts)), h('td', null, u.client), h('td', null, u.model), h('td', null, u.device),
            h('td', { class: 'r' }, `${(u.ms / 1000).toFixed(1)} s`), h('td', { class: 'r' }, u.status < 300 ? 'OK' : `Error ${u.status}`)))))) : h('div', { class: 'empty', style: { paddingTop: 0 } }, h('p', null, 'Nothing yet.')))));
  }

  // ---------------- data ----------------

  async function refresh() {
    try { st = await api('/api/ai/status'); } catch (e) { return; }
    if (!alive) return;
    models = st.models;
    if (!controller) { const sig = models.map((m) => m.id + m.tether_devices.join()).join('|'); if (sig !== refresh.sig) { refresh.sig = sig; fillModels(); } }
    renderSharing(); renderConnect();
  }

  apply(); renderEmpty(); sendBtn.disabled = true;
  refresh();
  const timer = setInterval(() => { if (!document.hidden) { refresh(); if (tab === 'grid') refreshGrid(); } }, 3000);
  return () => { alive = false; clearInterval(timer); controller?.abort(); };
}
