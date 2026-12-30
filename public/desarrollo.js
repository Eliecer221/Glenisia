const $ = (selector) => document.querySelector(selector);
const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* sin almacenamiento */ } },
};

let lastResult = null;

function providerHint(message) {
  if (/503|502|504|402|429|l[ií]mite|proveedor/i.test(message)) {
    return message + ' Abre Ajustes y usa tu propia clave para no depender del proveedor público.';
  }
  return message;
}

function note(text, kind) {
  const node = $('#dev-note');
  node.textContent = text;
  node.className = 'hint small' + (kind ? ' ' + kind : '');
}

function status(text, kind) {
  $('#dev-status-text').textContent = text;
  $('#dev-status').className = 'pill' + (kind === 'error' ? ' offline' : kind === 'ok' ? ' online' : '');
}

// El chat guarda la clave y el endpoint en este navegador; el taller usa los mismos.
function providerHeaders() {
  const headers = { 'content-type': 'application/json' };
  const key = store.get('glenis.key');
  const base = store.get('glenis.base');
  const model = store.get('glenis.model');
  if (key) headers['x-glenis-key'] = key;
  if (base) headers['x-glenis-base'] = base;
  if (model) headers['x-glenis-model'] = model;
  return headers;
}

function download(name, text) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function renderBlocks(blocks) {
  const output = $('#dev-output');
  output.textContent = '';
  if (!blocks.length) {
    output.innerHTML = '<p class="hint">El modelo respondió sin bloques de código. Revisa el texto de abajo.</p>';
    return;
  }
  blocks.forEach((block, index) => {
    const wrapper = document.createElement('div');
    wrapper.className = 'code-block';

    const head = document.createElement('div');
    head.className = 'code-head';
    const label = document.createElement('span');
    label.textContent = (block.file || 'bloque ' + (index + 1)) + (block.language ? ' · ' + block.language : '');
    const actions = document.createElement('span');
    actions.className = 'code-actions';

    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'ghost';
    copy.textContent = 'Copiar';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(block.code);
        copy.textContent = 'Copiado';
        setTimeout(() => { copy.textContent = 'Copiar'; }, 1500);
      } catch {
        copy.textContent = 'No se pudo';
      }
    });

    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'ghost';
    save.textContent = 'Descargar';
    save.addEventListener('click', () => {
      const name = block.file || ('glenis-bloque-' + (index + 1) + (block.language ? '.' + block.language : '.txt'));
      download(name.split('/').pop(), block.code);
    });

    actions.append(copy, save);
    head.append(label, actions);

    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = block.code;
    pre.append(code);

    wrapper.append(head, pre);
    output.append(wrapper);
  });
}

async function generate() {
  const goal = $('#dev-goal').value.trim();
  if (goal.length < 8) {
    note('Escribe un objetivo de al menos 8 caracteres.', 'error');
    return;
  }
  const button = $('#dev-run');
  button.disabled = true;
  status('Generando…');
  note('Llamando al modelo real. Puede tardar entre 5 y 40 segundos.');
  $('#dev-meta').textContent = 'generando…';
  try {
    const res = await fetch('/api/develop', {
      method: 'POST',
      headers: providerHeaders(),
      body: JSON.stringify({
        goal,
        language: $('#dev-language').value.trim(),
        context: $('#dev-context').value.trim(),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      note(providerHint(data.error || ('El servidor respondió ' + res.status + '.')), 'error');
      status('Error', 'error');
      $('#dev-meta').textContent = 'sin generar';
      return;
    }
    lastResult = data;
    renderBlocks(data.blocks || []);
    $('#dev-prose').textContent = data.prose || '';
    const total = (data.blocks || []).reduce((sum, block) => sum + (block.bytes || 0), 0);
    $('#dev-meta').textContent = (data.blocks || []).length + ' archivos · ' + Math.round(total / 1024)
      + ' KB · ' + data.model + ' · ' + data.elapsedMs + ' ms';
    $('#dev-save').disabled = !(data.blocks || []).length;
    note('Código generado. Revísalo, cópialo o guárdalo como propuesta.', 'ok');
    status('Listo', 'ok');
  } catch (err) {
    note('Falló la llamada: ' + (err && err.message ? err.message : 'error de red'), 'error');
    status('Error', 'error');
  } finally {
    button.disabled = false;
  }
}

async function saveProposal() {
  if (!lastResult) return;
  const button = $('#dev-save');
  button.disabled = true;
  try {
    const res = await fetch('/api/develop/proposals', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        goal: lastResult.goal,
        language: lastResult.language,
        model: lastResult.model,
        prose: lastResult.prose,
        blocks: lastResult.blocks,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      note(data.error || 'No se pudo guardar la propuesta.', 'error');
      return;
    }
    note('Propuesta guardada con estado «pendiente».', 'ok');
    await loadProposals();
  } catch (err) {
    note('No se pudo guardar: ' + (err && err.message ? err.message : 'error de red'), 'error');
  } finally {
    button.disabled = false;
  }
}

async function loadProposals() {
  const list = $('#dev-list');
  try {
    const res = await fetch('/api/develop/proposals');
    const data = await res.json();
    const proposals = data.proposals || [];
    list.textContent = '';
    if (!proposals.length) {
      list.innerHTML = '<li class="hint">Todavía no hay propuestas.</li>';
      return;
    }
    proposals.forEach((proposal) => {
      const item = document.createElement('li');
      const goal = document.createElement('span');
      goal.className = 'goal';
      goal.textContent = proposal.goal;
      const meta = document.createElement('span');
      meta.className = 'meta';
      const when = new Date(proposal.createdAt).toLocaleString('es');
      meta.textContent = when + ' · ' + (proposal.blocks || []).length + ' archivos · ' + (proposal.model || 'modelo');
      const row = document.createElement('span');
      row.className = 'row';
      const badge = document.createElement('span');
      badge.className = 'badge ' + proposal.status;
      badge.textContent = proposal.status;
      row.append(badge);
      if (proposal.status !== 'aprobada') {
        const approve = document.createElement('button');
        approve.type = 'button';
        approve.className = 'ghost';
        approve.textContent = 'Aprobar';
        approve.addEventListener('click', async () => {
          const response = await fetch('/api/develop/proposals/' + proposal.id + '/approve', { method: 'POST' });
          if (response.ok) await loadProposals();
        });
        row.append(approve);
      }
      item.append(goal, meta, row);
      list.append(item);
    });
  } catch {
    list.innerHTML = '<li class="hint">No se pudieron cargar las propuestas.</li>';
  }
}

$('#dev-run').addEventListener('click', generate);
$('#dev-save').addEventListener('click', saveProposal);
$('#dev-refresh').addEventListener('click', loadProposals);
$('#dev-clean').addEventListener('click', () => {
  $('#dev-goal').value = '';
  $('#dev-context').value = '';
  $('#dev-output').textContent = '';
  $('#dev-prose').textContent = '';
  $('#dev-meta').textContent = 'sin generar';
  $('#dev-save').disabled = true;
  lastResult = null;
  note('Sin plantillas ni respuestas preparadas: cada generación llama al modelo real configurado.');
});

loadProposals();
