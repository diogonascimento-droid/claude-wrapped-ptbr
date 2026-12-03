#!/usr/bin/env node
// Claude Wrapped: reads your local Claude Code history and builds a
// Wrapped-style story page. Everything stays on this computer.
//
//   node wrapped.mjs [--year 2026] [--name Alex] [--chat <claude.ai export .zip or folder>] [--out <dir>] [--no-open]
//
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { execSync, spawn } from 'node:child_process';
import { scanChatExport } from './chat-export.mjs';
import { fichaComportamental } from './common.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..');

// ---------- args ----------
const argv = process.argv.slice(2);
const arg = (name, def) => { const i = argv.indexOf('--' + name); return i === -1 ? def : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : true); };
const YEAR = Number(arg('year', new Date().getFullYear()));
const OPEN = !argv.includes('--no-open');
const CHAT = (v => (v && v !== true ? String(v) : null))(arg('chat', null));
const OUT_DIR = path.resolve(String(arg('out', path.join(os.homedir(), 'claude-wrapped'))));
const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const log = (...a) => process.stderr.write(a.join(' ') + '\n');

// ---------- find transcripts ----------
const projectsDir = path.join(CLAUDE_DIR, 'projects');
if (!fs.existsSync(projectsDir) && !CHAT) {
  log(`Nenhum histórico do Claude Code encontrado em ${projectsDir}. Use o Claude Code por algumas sessões antes, ou passe --chat <zip da exportação do claude.ai>.`);
  process.exit(2);
}
function walk(dir, out) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.jsonl')) {
      try { const st = fs.statSync(p); if (new Date(st.mtimeMs).getFullYear() >= YEAR) out.push({ p, size: st.size }); } catch {}
    }
  }
  return out;
}
const groups = [];
for (const d of (fs.existsSync(projectsDir) ? fs.readdirSync(projectsDir, { withFileTypes: true }) : [])) {
  if (!d.isDirectory()) continue;
  const files = walk(path.join(projectsDir, d.name), []);
  if (files.length) groups.push({ files, size: files.reduce((a, f) => a + f.size, 0) });
}
const totalFiles = groups.reduce((a, g) => a + g.files.length, 0);
const totalBytes = groups.reduce((a, g) => a + g.size, 0);
if (totalFiles) log(`Claude Wrapped ${YEAR}: lendo ${totalFiles} arquivos de sessão (${(totalBytes / 1e9).toFixed(2)} GB) de ${projectsDir}`);
const noHistory = () => {
  log(`\nNenhuma sessão do Claude Code de ${YEAR} foi encontrada neste computador, então ainda não há o que embrulhar.`);
  log(`Use o Claude Code por alguns dias e rode de novo. Anos anteriores: acrescente --year ${YEAR - 1}. Usa mais o app do Claude? Exporte seus dados no claude.ai (Configurações > Privacidade > Exportar dados) e acrescente --chat <o zip>.`);
  process.exit(2);
};
if (!totalFiles && !CHAT) noHistory();

// ---------- scan in parallel (one project folder never splits across workers) ----------
const nWorkers = Math.max(1, Math.min(8, (os.cpus()?.length || 2) - 1, groups.length));
const buckets = Array.from({ length: nWorkers }, () => ({ files: [], size: 0 }));
groups.sort((a, b) => b.size - a.size);
for (const g of groups) { const b = buckets.reduce((m, x) => (x.size < m.size ? x : m)); b.files.push(...g.files.map(f => f.p)); b.size += g.size; }

const t0 = Date.now();
let doneFiles = 0, lastPct = 0;
const wall = new Uint8Array(367 * 1440);
const parts = await Promise.all(buckets.filter(b => b.files.length).map(b => new Promise((resolve, reject) => {
  const w = new Worker(path.join(HERE, 'scan-worker.mjs'), { workerData: { files: b.files, year: YEAR } });
  w.on('message', m => {
    if (m.progress) {
      doneFiles++;
      const pct = Math.floor((doneFiles / totalFiles) * 10) * 10;
      if (pct > lastPct) { lastPct = pct; log(`  ${pct}%`); }
    } else if (m.done) { for (let i = 0; i < wall.length; i++) wall[i] |= m.minuteMap[i]; resolve(m.done); }
  });
  w.on('error', reject);
})));
if (totalFiles) log(`  lido em ${((Date.now() - t0) / 1000).toFixed(1)}s`);

// ---------- merge ----------
function mergeAgg(acc, p) {
  for (const [k, v] of Object.entries(p)) {
    if (typeof v === 'number') acc[k] = (acc[k] || 0) + v;
    else if (Array.isArray(v) && k === 'sessions') acc[k] = (acc[k] || []).concat(v);
    else if (Array.isArray(v)) acc[k] = (acc[k] || new Array(v.length).fill(0)).map((x, i) => x + v[i]);
    else if (k === 'firstPrompt') { if (v && (!acc[k] || v.ts < acc[k].ts)) acc[k] = v; }
    else if (k === 'longestPrompt') { if (v && (!acc[k] || v.words > acc[k].words)) acc[k] = v; }
    else if (v && typeof v === 'object') {
      acc[k] ||= {};
      for (const [kk, vv] of Object.entries(v)) {
        if (typeof vv === 'number') acc[k][kk] = (acc[k][kk] || 0) + vv;
        else { const t = (acc[k][kk] ||= {}); for (const [a, b] of Object.entries(vv)) t[a] = (t[a] || 0) + b; }
      }
    }
  }
  return acc;
}
const A = parts.reduce(mergeAgg, {});
A.hours ||= new Array(24).fill(0); A.weekdays ||= new Array(7).fill(0);
A.prompts ||= 0; A.sessions ||= []; A.days ||= {}; A.models ||= {};

// ---------- older activity Claude Code keeps outside transcripts ----------
// history.jsonl (typed prompts) and stats-cache.json (/stats daily totals) often reach further back.
const pad = n => (n < 10 ? '0' + n : '' + n);
const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const transcriptDays = new Set(Object.keys(A.days).filter(k => A.days[k].prompts || A.days[k].msgs));
let extraDays = 0, extraPrompts = 0;
try {
  const lines = fs.readFileSync(path.join(CLAUDE_DIR, 'history.jsonl'), 'utf8').split('\n');
  for (const l of lines) {
    if (!l) continue;
    let o; try { o = JSON.parse(l); } catch { continue; }
    const d = new Date(o.timestamp);
    if (d.getFullYear() !== YEAR) continue;
    const k = dayKey(d);
    if (transcriptDays.has(k)) continue;
    const t = String(o.display || '').trim();
    if (!t) continue;
    const dd = (A.days[k] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0, history: true });
    dd.prompts++; A.prompts++; extraPrompts++;
    A.hours[d.getHours()]++; A.weekdays[d.getDay()]++;
    if (!A.firstPrompt || d.getTime() < A.firstPrompt.ts) A.firstPrompt = { ts: d.getTime(), text: t.replace(/\s+/g, ' ').slice(0, 160), project: o.project ? path.basename(o.project) : null };
  }
} catch {}
try {
  const sc = JSON.parse(fs.readFileSync(path.join(CLAUDE_DIR, 'stats-cache.json'), 'utf8'));
  for (const a of sc.dailyActivity || []) {
    if (!a.date?.startsWith(String(YEAR)) || transcriptDays.has(a.date)) continue;
    const dd = (A.days[a.date] ||= { prompts: 0, msgs: 0, minutes: 0, tokens: 0, sessions: 0, history: true });
    if (!dd.sessions && a.sessionCount) { dd.sessions = a.sessionCount; A.extraSessions = (A.extraSessions || 0) + a.sessionCount; }
    if (!dd.msgs && a.messageCount) dd.msgs = Math.round(a.messageCount / 2);
  }
} catch {}
for (const k of Object.keys(A.days)) if (!transcriptDays.has(k)) extraDays++;
// Claude Code coverage, before chats fill in the rest of the year.
const codeDayKeys = Object.keys(A.days).filter(k => A.days[k].prompts || A.days[k].msgs).sort();

// ---------- claude.ai chat export (optional) ----------
let chat = null;
if (CHAT) {
  try {
    const t1 = Date.now();
    const r = scanChatExport(CHAT, YEAR);
    if (!r.chat.conversations) {
      // The file was read but nothing in it was usable: say why instead of building an empty chat slide.
      const sn = r.seen, yrs = Object.keys(sn.years).sort().reverse();
      if (!sn.conversations) log(`\nA exportação de chats não tem nenhuma conversa.`);
      else if (!sn.inYear && yrs.length) log(`\nA exportação tem ${sn.conversations.toLocaleString('pt-BR')} chats, mas nenhum de ${YEAR}. Tem chats de ${yrs.join(', ')}. Tente --year ${yrs[0]}.`);
      else {
        log(`\nA exportação tem ${sn.conversations.toLocaleString('pt-BR')} chats e ${sn.messages.toLocaleString('pt-BR')} mensagens, mas nenhuma pôde ser lida como pedido seu. O formato da exportação pode ter mudado.`);
        log(`  campos do chat: ${(sn.convKeys || []).join(', ') || 'nenhum'}`);
        log(`  campos da mensagem: ${(sn.msgKeys || []).join(', ') || 'nenhum'}`);
      }
      throw new Error('nada para acrescentar dela');
    }
    mergeAgg(A, r.agg);
    for (let i = 0; i < wall.length; i++) wall[i] |= r.minuteMap[i];
    chat = r.chat;
    log(`  exportação de chats: ${chat.conversations.toLocaleString('pt-BR')} chats de ${YEAR} lidos em ${((Date.now() - t1) / 1000).toFixed(1)}s`);
  } catch (e) {
    log(`\nNão foi possível ler a exportação de chats: ${e.message}`);
    if (!totalFiles) process.exit(2);
    log('Seguindo só com o histórico do Claude Code.');
  }
}
if (!A.prompts) noHistory();

// ---------- models & value ----------
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
function prettyModel(id) {
  const s = id.replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '');
  let m = s.match(/^(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d{1,2}))?(?:-|$)/);
  if (m) return { family: m[1], ver: Number(m[2] + '.' + (m[3] || 0)), name: `${cap(m[1])} ${m[2]}${m[3] ? '.' + m[3] : ''}` };
  m = s.match(/^(\d+)(?:-(\d))?-(opus|sonnet|haiku)/);
  if (m) return { family: m[3], ver: Number(m[1] + '.' + (m[2] || 0)), name: `${cap(m[3])} ${m[1]}${m[2] ? '.' + m[2] : ''}` };
  return { family: 'other', ver: 0, name: id };
}
// USD per million tokens: [input, output, cache read]. Cache writes are billed at 1.25x input.
function price(family, v) {
  switch (family) {
    case 'fable': case 'mythos': return v >= 5.2 ? [8, 40, 0.2] : v >= 5.1 ? [10, 50, 0.25] : [10, 50, 1];
    case 'opus': return v >= 5.5 ? [4, 20, 0.2] : v >= 4.5 ? [5, 25, 0.5] : [15, 75, 1.5];
    case 'sonnet': return v >= 5.5 ? [2, 10, 0.1] : v >= 5 ? [2, 10, 0.2] : [3, 15, 0.3];
    case 'haiku': return v >= 5.5 ? [0.1, 0.5, 0.01] : v >= 4.5 ? [1, 5, 0.1] : v >= 3.5 ? [0.8, 4, 0.08] : [0.25, 1.25, 0.03];
    default: return [3, 15, 0.3];
  }
}
const modelRows = {};
let usd = 0, tokIn = 0, tokOut = 0, tokCR = 0, tokCW = 0;
for (const [id, m] of Object.entries(A.models)) {
  const pm = prettyModel(id);
  const [pi, po, pr] = price(pm.family, pm.ver);
  const cost = (m.input * pi + m.output * po + m.cacheRead * pr + m.cacheWrite * pi * 1.25) / 1e6;
  usd += cost; tokIn += m.input; tokOut += m.output; tokCR += m.cacheRead; tokCW += m.cacheWrite;
  const r = (modelRows[pm.name] ||= { name: pm.name, family: pm.family, msgs: 0, tokens: 0, output: 0, usd: 0 });
  r.msgs += m.msgs; r.tokens += m.input + m.output + m.cacheRead + m.cacheWrite; r.output += m.output; r.usd += cost;
}
const totalMsgs = Object.values(modelRows).reduce((a, r) => a + r.msgs, 0) || 1;
const models = Object.values(modelRows).sort((a, b) => b.msgs - a.msgs)
  .map(r => ({ ...r, share: r.msgs / totalMsgs, usd: Math.round(r.usd) }));

// ---------- days, streaks, time ----------
const activeDayKeys = Object.keys(A.days).filter(k => A.days[k].prompts || A.days[k].msgs).sort();
let longest = 0, run = 0, prev = null, longestEnd = null;
for (const k of activeDayKeys) {
  const d = new Date(k + 'T12:00:00');
  run = prev && Math.round((d - prev) / 864e5) === 1 ? run + 1 : 1;
  if (run > longest) { longest = run; longestEnd = k; }
  prev = d;
}
const activeMinutes = A.sessions.reduce((a, s) => a + s.activeMin, 0); // Claude-time, parallel sessions add up
let wallMinutes = 0; const wallByDay = {};
const Y0 = new Date(YEAR, 0, 1).getTime();
for (let i = 0; i < wall.length; i++) if (wall[i]) { wallMinutes++; const k = dayKey(new Date(Y0 + i * 60000)); wallByDay[k] = (wallByDay[k] || 0) + 1; }
const tokenDays = activeDayKeys.filter(k => A.days[k].tokens > 0).length || 1;
const biggest = activeDayKeys.reduce((b, k) => (!b || A.days[k].prompts > A.days[b].prompts ? k : b), null);
const sessionsMain = A.sessions.filter(s => s.prompts > 0);
const longestSession = sessionsMain.reduce((b, s) => (!b || s.activeMin > b.activeMin ? s : b), null);
const sortedLens = sessionsMain.map(s => s.activeMin).sort((a, b) => a - b);
const medianSession = sortedLens.length ? sortedLens[Math.floor(sortedLens.length / 2)] : 0;

// ---------- projects, use cases, tools ----------
const projMap = {};
for (const s of sessionsMain) {
  const name = s.project || 'sem nome';
  const p = (projMap[name] ||= { name, minutes: 0, sessions: 0, prompts: 0 });
  p.minutes += s.activeMin; p.sessions++; p.prompts += s.prompts;
}
const projects = Object.values(projMap).sort((a, b) => b.minutes - a.minutes || b.prompts - a.prompts);
const caseMap = {};
for (const s of sessionsMain) { const c = (caseMap[s.cat] ||= { name: s.cat, sessions: 0, prompts: 0 }); c.sessions++; c.prompts += s.prompts; }
const caseTotal = sessionsMain.reduce((a, s) => a + s.prompts, 0) || 1;
const useCases = Object.values(caseMap).sort((a, b) => b.prompts - a.prompts).map(c => ({ ...c, share: c.prompts / caseTotal }));
const top = (o, n = 10) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));
const toolTotal = Object.values(A.tools || {}).reduce((a, b) => a + b, 0);
const langTotal = Object.values(A.langs || {}).reduce((a, b) => a + b, 0) || 1;
const langs = top(A.langs, 8).map(l => ({ ...l, share: l.count / langTotal }));

// ---------- percentile (estimate) ----------
// Benchmark: Anthropic's Claude Code cost docs say the average is about $13 per developer per
// active day, under $30 for 90% of users. Modeled as a log-normal with median $8.33, sigma 1.0.
function phi(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = 0.3989423 * Math.exp(-z * z / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
const perDay = usd / tokenDays;
const topRaw = perDay > 0 ? (1 - phi((Math.log(perDay) - Math.log(8.33)) / 1.0)) * 100 : 100;
const BUCKETS = [0.01, 0.1, 0.5, 1, 2, 3, 5, 10, 15, 20, 25, 30, 40, 50];
const topPct = BUCKETS.find(b => topRaw <= b) ?? null;

// ---------- Brasil: câmbio, CLT, feriados, hora extra, ficha comportamental ----------
// Câmbio: média da PTAX de venda (Banco Central) no período de uso. Só a pergunta "qual o dólar entre tal e tal data" sai do computador.
const FX_FIXO = { rate: 5.5501, date: '2026-11-30' }; // PTAX de venda de 30/11/2026, usada quando não há internet
const SALARIO_MINIMO = { valor: 1621, fonte: 'Decreto nº 12.797, de 23/12/2025' };
const mdy = k => { const [y, m, d] = k.split('-'); return `${m}-${d}-${y}`; };
async function cambio(from, to) {
  const forced = Number(String(arg('cambio', '')).replace(',', '.'));
  if (forced > 0) return { rate: forced, fonte: 'manual', from, to, dias: 0 };
  try {
    const url = `https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/CotacaoDolarPeriodo(dataInicial=@dataInicial,dataFinalCotacao=@dataFinalCotacao)?@dataInicial='${mdy(from)}'&@dataFinalCotacao='${mdy(to)}'&$format=json&$select=cotacaoVenda,dataHoraCotacao`;
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const v = ((await r.json()).value || []).map(x => x.cotacaoVenda).filter(x => x > 0);
    if (!v.length) throw new Error('sem cotações no período');
    return { rate: v.reduce((a, b) => a + b, 0) / v.length, fonte: 'ptax', from, to, dias: v.length };
  } catch (e) {
    log(`  cotação do Banco Central indisponível (${e.message}); usando a PTAX fixa de ${FX_FIXO.date}.`);
    return { rate: FX_FIXO.rate, fonte: 'fixa', from: FX_FIXO.date, to: FX_FIXO.date, dias: 0 };
  }
}
const today = dayKey(new Date());
const fxFrom = activeDayKeys[0] || today;
const fxTo = activeDayKeys.at(-1) && activeDayKeys.at(-1) < today ? activeDayKeys.at(-1) : today;
const fx = await cambio(fxFrom, fxTo);
const brl = usd * fx.rate;

// "Se o Claude fosse CLT": salário de referência da profissão do gênero principal, mais encargos.
// Fontes consultadas em 03/12/2026. Robert Half = Guia Salarial 2026, mediana nacional.
// Salario.com.br = média de admitidos e desligados CLT (Novo Caged), todos os níveis.
const CARGOS = {
  dev: { cargo: 'desenvolvedor(a) full-stack pleno', salario: 12600, fonte: 'Robert Half, Guia Salarial 2026 (mediana)' },
  dados: { cargo: 'cientista de dados', salario: 10764, fonte: 'Salario.com.br / Novo Caged (média, dez/2026)' },
  redator: { cargo: 'redator(a) publicitário(a)', salario: 3103, fonte: 'Salario.com.br / Novo Caged (média, dez/2026)' },
  designer: { cargo: 'designer gráfico', salario: 3934, fonte: 'Salario.com.br / Novo Caged (média, 2026)' },
  devops: { cargo: 'analista de DevOps', salario: 19250, fonte: 'Robert Half, Guia Salarial 2026 (mediana)' },
  qa: { cargo: 'analista de testes pleno', salario: 10450, fonte: 'Robert Half, Guia Salarial 2026 (mediana)' },
  negocios: { cargo: 'analista de negócios', salario: 10000, fonte: 'Robert Half, Guia Salarial 2026 (mediana)' },
};
const CARGO_POR_GENERO = {
  'Apps e sites': 'dev', 'Correção de bugs': 'dev', 'Automação e agentes': 'dev', 'Refatoração e limpeza': 'dev',
  'Dados e análise': 'dados', 'Escrita e conteúdo': 'redator', 'Design e mídia': 'designer',
  'Infra e configuração': 'devops', 'Testes e revisão': 'qa', 'Pesquisa e aprendizado': 'negocios',
};
// Encargos (empresa fora do Simples): 13º e 1/3 de férias sobre 12 salários, e sobre tudo isso
// FGTS 8% + INSS patronal 20% + RAT 2% + terceiros 5,8% = 35,8%. Fica ~1,51 salário por mês. Benefícios não entram.
const FATOR_ENCARGOS = ((12 + 1 + 1 / 3) / 12) * (1 + 0.08 + 0.20 + 0.02 + 0.058);
const HORAS_MES = 220;
const generoTop = useCases.find(u => u.name !== 'Outros assuntos')?.name || null;
const cargo = CARGOS[CARGO_POR_GENERO[generoTop] || 'dev'];
// Produtividade: a Anthropic estimou que tarefas feitas com o Claude levam ~80% menos tempo
// ("Estimating AI productivity gains from Claude conversations", nov/2025; estimativa do próprio Claude
// sobre 100 mil conversas), ou seja, 1 h sua com o Claude rende ~5 h de uma pessoa sozinha.
const PRODUTIVIDADE = 5;
// Suas horas com o Claude (relógio de parede, sessões paralelas contadas uma vez) × produtividade
// = horas que um profissional levaria sozinho para entregar o mesmo.
const horasComClaude = Math.round(wallMinutes / 60) || Math.round(activeMinutes / 60);
const horasPessoa = horasComClaude * PRODUTIVIDADE;
const clt = horasComClaude > 0 ? {
  ...cargo, genero: generoTop, horasComClaude, produtividade: PRODUTIVIDADE, horas: horasPessoa, horasMes: HORAS_MES,
  fatorEncargos: Math.round(FATOR_ENCARGOS * 1000) / 1000,
  custoMes: Math.round(cargo.salario * FATOR_ENCARGOS), custoHora: Math.round(cargo.salario * FATOR_ENCARGOS / HORAS_MES * 100) / 100,
  meses: Math.round(horasPessoa / HORAS_MES * 10) / 10, custo: Math.round(horasPessoa / HORAS_MES * cargo.salario * FATOR_ENCARGOS),
} : null;

// Feriados nacionais (e os pontos facultativos de Carnaval e Corpus Christi).
function pascoa(y) { const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451); const mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1; return new Date(y, mo - 1, da); }
const addDias = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const P0 = pascoa(YEAR);
const FERIADOS = [
  [`${YEAR}-01-01`, 'Confraternização Universal'], [dayKey(addDias(P0, -48)), 'Carnaval'], [dayKey(addDias(P0, -47)), 'Carnaval'],
  [dayKey(addDias(P0, -2)), 'Sexta-feira Santa'], [`${YEAR}-04-21`, 'Tiradentes'], [`${YEAR}-05-01`, 'Dia do Trabalho'],
  [dayKey(addDias(P0, 60)), 'Corpus Christi'], [`${YEAR}-09-07`, 'Independência'], [`${YEAR}-10-12`, 'Nossa Senhora Aparecida'],
  [`${YEAR}-11-02`, 'Finados'], [`${YEAR}-11-15`, 'Proclamação da República'], [`${YEAR}-11-20`, 'Consciência Negra'], [`${YEAR}-12-25`, 'Natal'],
];
const feriadoSet = new Set(FERIADOS.map(f => f[0]));
const activeSet = new Set(activeDayKeys);
const feriados = FERIADOS.filter(([k]) => activeSet.has(k)).map(([date, nome]) => ({ date, nome }));

// Hora extra: minutos com o Claude, em faixas que não se sobrepõem (somam o total).
// Expediente de referência: segunda a sexta, 9h às 18h. Noturno: 22h às 5h (adicional noturno da CLT).
const horaExtra = { expediente: 0, foraExpediente: 0, noturno: 0, fimDeSemana: 0 };
for (let i = 0; i < wall.length; i++) {
  if (!wall[i]) continue;
  const d = new Date(Y0 + i * 60000), h = d.getHours(), wd = d.getDay();
  if (h >= 22 || h < 5) horaExtra.noturno++;
  else if (wd === 0 || wd === 6 || feriadoSet.has(dayKey(d))) horaExtra.fimDeSemana++;
  else if (h >= 9 && h < 18) horaExtra.expediente++;
  else horaExtra.foraExpediente++;
}
// Quanto você ficaria devendo ao Claude de hora extra, se ele fosse CLT.
// Produtividade: mesma de cima (PRODUTIVIDADE).
// Adicionais da CLT: hora extra +50% (dia útil), +100% (fim de semana e feriado), adicional noturno +20% sobre a hora extra.
{
  const base = cargo.salario / HORAS_MES, H = m => m / 60;
  const pessoa = H(horaExtra.foraExpediente + horaExtra.noturno + horaExtra.fimDeSemana) * PRODUTIVIDADE;
  const reais = PRODUTIVIDADE * base * (H(horaExtra.foraExpediente) * 1.5 + H(horaExtra.noturno) * 1.5 * 1.2 + H(horaExtra.fimDeSemana) * 2);
  Object.assign(horaExtra, { produtividade: PRODUTIVIDADE, cargo: cargo.cargo, salario: cargo.salario, horaBase: Math.round(base * 100) / 100,
    horasPessoa: Math.round(pessoa), reais: Math.round(reais) });
}

// Ficha comportamental: brincadeira com base em contagens reais (regras em common.mjs).
const ficha = fichaComportamental(A);
const { educacao, chance } = ficha;

// ---------- personality ----------
const T = A.tools || {};
const builds = (T.Edit || 0) + (T.Write || 0) + (T.MultiEdit || 0) + (T.NotebookEdit || 0);
const reads = (T.Read || 0) + (T.Grep || 0) + (T.Glob || 0) + (T.WebFetch || 0) + (T.WebSearch || 0) + (T.LS || 0);
const hoursTotal = A.hours.reduce((a, b) => a + b, 0) || 1;
const share = (from, to) => { let n = 0; for (let h = from; h !== to; h = (h + 1) % 24) n += A.hours[h]; return n / hoursTotal; };
const sessionsN = Math.max(1, sessionsMain.length);
const activeDaysN = Math.max(1, activeDayKeys.length);
const clamp = x => Math.max(0, Math.min(1, x));
const caseShare = name => (caseMap[name]?.prompts || 0) / caseTotal;
const traits = {
  build: builds / Math.max(1, builds + reads),
  night: share(21, 4),
  early: share(5, 10),
  delegate: clamp((A.subagentsSpawned || 0) / sessionsN / 3),
  marathon: clamp(medianSession / 90),
  polite: clamp(((A.please || 0) + (A.thanks || 0)) / Math.max(1, A.prompts) / 0.25),
  toolsmith: clamp((((T.Skill || 0) + (T.MCP || 0)) / Math.max(1, toolTotal)) / 0.08 + (A.slashPrompts || 0) / Math.max(1, A.prompts) * 2),
  shipper: clamp((A.gitCommits || 0) / activeDaysN / 3),
  research: reads / Math.max(1, builds + reads),
  variety: clamp(projects.length / 25),
  speed: clamp(sessionsN / activeDaysN / 8),
};
const ARCHETYPES = [
  { key: 'architect', name: 'Mão na Massa', score: traits.build * 0.6 + traits.marathon * 0.4, colors: ['#1C7A57', '#FFC23C'],
    tagline: 'Você veio para construir, e construiu muito.', desc: 'A maior parte do seu tempo com o Claude virou coisa feita: arquivos novos, edições grandes, sistemas inteiros. Você pensa na planta e deixa o Claude assentar os tijolos.' },
  { key: 'owl', name: 'Corujão', score: traits.night * 1.6, colors: ['#11707C', '#3EC7D8'],
    tagline: 'Suas melhores ideias aparecem depois que escurece.', desc: 'Boa parte dos seus pedidos chegou depois das 21h. Enquanto todo mundo dormia, você e o Claude estavam entregando.' },
  { key: 'lark', name: 'Café com Pão', score: traits.early * 1.4, colors: ['#FFC23C', '#FF8A3D'],
    tagline: 'Primeiro o café, depois o Claude.', desc: 'Você resolve o melhor do dia antes de a maioria abrir o notebook. É de manhã que a mágica acontece.' },
  { key: 'delegator', name: 'Dono da Firma', score: traits.delegate * 1.1, colors: ['#1C7A57', '#3EC7D8'],
    tagline: 'Por que fazer sozinho se dá para comandar um time?', desc: 'Você colocou subagentes para trabalhar como um gestor com orçamento infinito de contratação. Você usa o Claude como uma equipe, não como um chat.' },
  { key: 'shipper', name: 'Sem Enrolação', score: traits.shipper, colors: ['#F26C7A', '#FFC23C'],
    tagline: 'Fez, testou, publicou. Próximo.', desc: 'Suas sessões terminam com coisa publicada. Você não fica polindo para sempre: fez, testou, subiu. Para você, o Claude é o colega que tira as coisas do papel.' },
  { key: 'toolsmith', name: 'Gambiarra de Luxo', score: traits.toolsmith * 0.9, colors: ['#11707C', '#F26C7A'],
    tagline: 'Você não usa o Claude. Você customiza o Claude.', desc: 'Habilidades, comandos e conectores tocam o seu dia a dia. Você transformou o Claude numa máquina feita sob medida, e ainda chama isso de gambiarra.' },
  { key: 'marathoner', name: 'Daqui Não Saio', score: traits.marathon * 0.85, colors: ['#1C7A57', '#FF8A3D'],
    tagline: 'Daqui ninguém me tira até resolver.', desc: 'Suas sessões são longas e profundas. Quando pega um problema, fica com ele até resolver.' },
  { key: 'speedrunner', name: 'Papo Reto', score: (1 - traits.marathon) * 0.45 + traits.speed * 0.45, colors: ['#FF8A3D', '#3EC7D8'],
    tagline: 'Entra, pede, resolve. Sem rodeio.', desc: 'Muitas sessões curtas e certeiras. Você sabe exatamente o que quer, pede e segue em frente.' },
  { key: 'wordsmith', name: 'Poeta de Plantão', score: caseShare('Escrita e conteúdo') * 1.8, colors: ['#F26C7A', '#F7A1A9'],
    tagline: 'Seu teclado tem voz própria.', desc: 'Roteiros, posts, e-mails e esboços. O Claude foi mais parceiro de escrita do que de programação.' },
  { key: 'detective', name: 'Caça-Pepino', score: caseShare('Correção de bugs') * 1.8 + traits.research * 0.15, colors: ['#3EC7D8', '#FFC23C'],
    tagline: 'Nenhum pepino sobrevive a você.', desc: 'Você passou o ano caçando o que estava quebrado e por quê. Mensagem de erro não te assusta: ela mostra onde procurar.' },
  { key: 'explorer', name: 'Curioso de Carteirinha', score: traits.variety * 0.6 + traits.research * 0.3, colors: ['#FF8A3D', '#1C7A57'],
    tagline: 'Um projeto novo a cada piscada.', desc: 'Você passou por mais projetos do que muita gente toca numa carreira inteira. Se tem botão, você aperta para ver o que acontece.' },
  { key: 'diplomat', name: 'Educação de Berço', score: traits.polite * 0.8, colors: ['#F7A1A9', '#FFC23C'],
    tagline: 'Educação, até com máquinas.', desc: 'Você disse "por favor" e "obrigado" mais do que quase todo mundo. Quando as máquinas dominarem o mundo, você está na lista dos poupados.' },
];
const persona = ARCHETYPES.reduce((b, a) => (a.score > b.score ? a : b));
const runnerUp = ARCHETYPES.filter(a => a !== persona).reduce((b, a) => (a.score > b.score ? a : b));
const meanHour = A.hours.reduce((a, n, h) => a + n * h, 0) / hoursTotal;
const code = [
  traits.build >= 0.3 ? 'C' : 'L',
  (A.subagentsSpawned || 0) / sessionsN >= 0.5 ? 'D' : 'S',
  traits.night > traits.early || meanHour >= 15 ? 'N' : 'M',
  medianSession >= 20 ? 'P' : 'R',
].join('');
const codeLegend = {
  C: ['Construtor', 'Você escreve mais do que lê.'], L: ['Leitor', 'Você explora antes de mexer em qualquer coisa.'],
  D: ['Delegador', 'Você passa trabalho para subagentes.'], S: ['Solo', 'Você e o Claude, cara a cara.'],
  N: ['Noturno', 'Você rende mais tarde.'], M: ['Matinal', 'Você rende mais cedo.'],
  P: ['Profundo', 'Sessões longas e profundas.'], R: ['Rápido', 'Sessões curtas e certeiras.'],
};

// ---------- name ----------
let name = arg('name', null);
if (!name || name === true) {
  try { name = execSync('git config --global user.name', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim().split(/\s+/)[0]; } catch {}
  if (!name) { try { name = os.userInfo().username; } catch { name = 'Você'; } }
  name = cap(String(name));
}

// ---------- assemble ----------
const heat = {};
for (const k of activeDayKeys) heat[k] = A.days[k].prompts || Math.max(1, Math.round((A.days[k].msgs || 0) / 4));
const peakHour = A.hours.indexOf(Math.max(...A.hours));
const fmtHour = h => `${h}h`;
const clockLabel = peakHour >= 21 || peakHour < 4 ? 'Coruja da madrugada' : peakHour < 10 ? 'Madrugador' : peakHour < 13 ? 'Construtor da manhã' : peakHour < 18 ? 'Operário da tarde' : 'Entregador do fim do dia';
const firstDay = activeDayKeys[0] || null;
const yearStart = `${YEAR}-01-01`;
const codeFirstDay = codeDayKeys[0] || null;
const coverageGap = codeFirstDay ? Math.round((new Date(codeFirstDay) - new Date(yearStart)) / 864e5) : 0;

const data = {
  version: 1, year: YEAR, name, generatedAt: new Date().toISOString(),
  coverage: { firstDay, lastDay: activeDayKeys.at(-1) || null, codeFirstDay, partial: coverageGap > 20, fromHistoryDays: extraDays, files: totalFiles, chat: !!chat },
  totals: {
    sessions: sessionsMain.length + (A.extraSessions || 0), prompts: A.prompts || 0, replies: A.assistantTurns || 0,
    activeHours: Math.round(wallMinutes / 60), minutes: Math.round(wallMinutes), claudeHours: Math.round(activeMinutes / 60), activeDays: activeDayKeys.length, longestStreak: longest, streakEnd: longestEnd,
    tokens: tokIn + tokOut + tokCR + tokCW, input: tokIn, output: tokOut, cacheRead: tokCR, cacheWrite: tokCW,
    claudeWords: A.claudeWords || 0, promptWords: A.promptWords || 0, linesWritten: A.linesWritten || 0,
    filesTouched: A.filesTouched || 0, subagents: A.subagentsSpawned || 0, commits: A.gitCommits || 0, pushes: A.gitPushes || 0,
    webSearches: A.webSearches || 0, webFetches: A.webFetches || 0, toolCalls: toolTotal, projects: projects.length,
    versions: Object.keys(A.versions || {}).length, medianSessionMin: medianSession,
    chats: chat?.conversations || 0, codeSessions: sessionsMain.filter(s => s.entry !== 'claude.ai').length,
  },
  chat,
  value: { usd: Math.round(usd), perActiveDay: Math.round(perDay * 100) / 100, topPct, benchmark: 'Anthropic: cerca de US$ 13 por desenvolvedor por dia ativo, menos de US$ 30 para 90% dos usuários',
    brl: Math.round(brl), brlPerActiveDay: Math.round(perDay * fx.rate * 100) / 100, fx: { ...fx, rate: Math.round(fx.rate * 10000) / 10000 },
    salariosMinimos: Math.round(brl / SALARIO_MINIMO.valor * 10) / 10, salarioMinimo: SALARIO_MINIMO },
  clt, feriados, horaExtra, ficha,
  models: models.slice(0, 6),
  projects: projects.slice(0, 5).map(p => ({ name: p.name, hours: Math.round(p.minutes / 6) / 10, sessions: p.sessions, prompts: p.prompts })),
  skills: top(A.skills, 5), slash: top(A.slash, 5), tools: top(A.tools, 8),
  mcp: top(Object.fromEntries(Object.entries(A.mcp || {}).filter(([k]) => !/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(k))), 5), agentTypes: top(A.agentTypes, 5),
  langs, useCases: useCases.slice(0, 8),
  clock: { hours: A.hours, peakHour, peakLabel: fmtHour(peakHour), label: clockLabel }, weekdays: A.weekdays,
  heat,
  biggestDay: biggest ? { date: biggest, prompts: A.days[biggest].prompts, hours: Math.round((wallByDay[biggest] || 0) / 6) / 10, claudeHours: Math.round(A.days[biggest].minutes / 6) / 10, sessions: A.days[biggest].sessions } : null,
  longestSession: longestSession ? { project: longestSession.project, minutes: longestSession.activeMin, date: dayKey(new Date(longestSession.start)), prompts: longestSession.prompts } : null,
  receipts: {
    absolutelyRight: A.absolutelyRight || 0, greatQuestion: A.greatQuestion || 0, please: A.please || 0, thanks: A.thanks || 0,
    sorry: A.sorry || 0, swears: A.swears || 0, pushback: A.pushback || 0, interrupts: A.interrupts || 0, allCaps: A.allCaps || 0,
    questions: A.questions || 0, wow: A.wow || 0, laughs: A.laughs || 0, greetings: A.greetings || 0, insults: A.insults || 0,
  },
  firstPrompt: A.firstPrompt ? { date: dayKey(new Date(A.firstPrompt.ts)), text: A.firstPrompt.text, project: A.firstPrompt.project } : null,
  entrypoints: A.entrypoints || {},
  personality: { key: persona.key, name: persona.name, tagline: persona.tagline, desc: persona.desc, colors: persona.colors, runnerUp: runnerUp.name,
    code, legend: code.split('').map(c => ({ letter: c, word: codeLegend[c][0], line: codeLegend[c][1] })),
    traits: [
      { label: 'Mão na massa', value: traits.build }, { label: 'Madrugada', value: traits.night },
      { label: 'Delegar', value: traits.delegate }, { label: 'Sessões longas', value: traits.marathon },
    ] },
};

// ---------- render ----------
fs.mkdirSync(OUT_DIR, { recursive: true });
const jsonPath = path.join(OUT_DIR, `claude-wrapped-${YEAR}.json`);
fs.writeFileSync(jsonPath, JSON.stringify(data, null, 2));
const tpl = fs.readFileSync(path.join(SKILL, 'assets', 'template.html'), 'utf8');
const html = tpl
  .replace('/*__WRAPPED_DATA__*/null', JSON.stringify(data).replace(/</g, '\\u003c'));
const htmlPath = path.join(OUT_DIR, `claude-wrapped-${YEAR}.html`);
fs.writeFileSync(htmlPath, html);

const t = data.totals;
log('');
log(`Pronto. ${t.prompts.toLocaleString('pt-BR')} pedidos, ${t.activeHours.toLocaleString('pt-BR')} horas, ${t.activeDays} dias ativos, modelo favorito ${models[0]?.name || 'n/d'}, personalidade ${persona.name}.`);
if (chat) log(`App do Claude: ${chat.conversations.toLocaleString('pt-BR')} chats, ${chat.messages.toLocaleString('pt-BR')} mensagens, ${chat.artifacts} artefatos.`);
log(`Câmbio: R$ ${fx.rate.toFixed(4)} (${fx.fonte}${fx.dias ? ', média de ' + fx.dias + ' dias' : ''}). Valor: R$ ${Math.round(brl).toLocaleString('pt-BR')}. Ficha: ${ficha.nome}, educação ${educacao}, chance ${chance}%.`);
if (data.coverage.partial) log(`Observação: seu histórico do Claude Code começa em ${codeFirstDay}. O Claude Code apaga as conversas depois de 30 dias, a menos que cleanupPeriodDays seja aumentado.`);
console.log(htmlPath);

if (OPEN) {
  try {
    if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', htmlPath], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'darwin') spawn('open', [htmlPath], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [htmlPath], { detached: true, stdio: 'ignore' }).unref();
  } catch {}
}
