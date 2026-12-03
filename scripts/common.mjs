// Claude Wrapped: helpers shared by the Claude Code scanner and the claude.ai chat export reader.

export const GAP_CAP_MS = 10 * 60 * 1000; // idle gaps longer than this do not count as active time

// Palavras inteiras, inclusive com acento (\b do JavaScript não enxerga letras acentuadas).
const W = (terms, flags = 'iu') => new RegExp(`(?<![\\p{L}\\p{N}_])(?:${terms.join('|')})(?![\\p{L}\\p{N}_])`, flags);

// "Gêneros" de uso, pontuados pelos primeiros pedidos de cada sessão ou chat (inglês e português).
export const OUTROS = 'Outros assuntos';
export const CATEGORIES = [
  ['Apps e sites', W(['build','app','apps','website','site','sites','landing page','component','componente','frontend','front-end','react','next\\.?js','ui','page','página','pagina','tela','telas','feature','implement','implementar','criar','construir','dashboard','painel','game','jogo','prototype','protótipo','mvp','extension','extensão'], 'giu')],
  ['Correção de bugs', W(['bug','bugs','error','errors','erro','erros','fix','fixing','corrigir','conserta','consertar','broken','quebrado','quebrou','crash','crashing','failing','fails','falha','falhando','doesn\'?t work','not working','não funciona','nao funciona','issue','problema','traceback','exception','stack trace','debug'], 'giu')],
  ['Automação e agentes', W(['automate','automation','automatizar','automação','workflow','fluxo','n8n','zapier','make\\.com','agent','agents','agente','agentes','cron','schedule','scheduled','agendar','agendada','webhook','integration','integração','mcp','pipeline','bot','scrape','scraper','robô'], 'giu')],
  ['Escrita e conteúdo', W(['write','writing','rewrite','escrever','escreva','reescrever','texto','script','roteiro','post','legenda','linkedin','email','e-mail','copy','blog','article','artigo','caption','newsletter','youtube','outline','tweet','thread','hook','title','título','description','descrição','proposal','proposta','mensagem'], 'giu')],
  ['Dados e análise', W(['data','dados','analy[sz]e','analysis','analisar','análise','csv','spreadsheet','planilha','sheet','excel','chart','gráfico','report','relatório','metrics','métricas','sql','database','banco de dados','numbers','números','stats','dashboard','forecast','previsão','bigquery','warehouse'], 'giu')],
  ['Pesquisa e aprendizado', W(['research','pesquisa','pesquisar','explain','explique','explicar','what is','o que é','how does','how do','como funciona','learn','aprender','compare','comparar','summari[sz]e','resumir','resumo','understand','entender','teach','ensinar','why does','por que','find out','descobrir'], 'giu')],
  ['Design e mídia', W(['design','logo','thumbnail','image','images','imagem','imagens','video','vídeo','animation','animação','animate','animar','color','cor','cores','font','fonte','style','estilo','brand','branding','marca','figma','render','edit','editar','photo','foto','fotos','music','música'], 'giu')],
  ['Infra e configuração', W(['deploy','deployment','publicar','install','instalar','setup','set up','configurar','config','configure','configuração','server','servidor','docker','git','github','vercel','netlify','firebase','env','ssh','vps','aws','gcp','domain','domínio','dns','ci'], 'giu')],
  ['Refatoração e limpeza', W(['refactor','refatorar','clean ?up','limpar','limpeza','organi[sz]e','organizar','rename','renomear','simplify','simplificar','restructure','reestruturar','reorgani[sz]e','migrate','migrar','migration','migração','tidy'], 'giu')],
  ['Testes e revisão', W(['test','tests','testing','teste','testes','testar','review','revisar','revisão','audit','auditoria','verify','verificar','check','conferir','checar','qa','lint','coverage','cobertura'], 'giu')],
];

export function categorize(text) {
  if (!text) return OUTROS;
  const t = text.toLowerCase();
  let cat = null, best = 0;
  for (const [name, re] of CATEGORIES) { const m = t.match(re); if (m && m.length > best) { best = m.length; cat = name; } }
  return cat || OUTROS;
}

export const pad = n => (n < 10 ? '0' + n : '' + n);
export const dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const inc = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };

export function wordCount(s) {
  let n = 0, inWord = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ws = c === 32 || c === 10 || c === 9 || c === 13;
    if (!ws && !inWord) { n++; inWord = true; } else if (ws) inWord = false;
  }
  return n;
}

export function newAgg() {
  return {
    files: 0, bytes: 0, subagentFiles: 0,
    models: {},               // model -> { msgs, input, output, cacheRead, cacheWrite }
    tools: {}, skills: {}, slash: {}, mcp: {}, agentTypes: {}, langs: {},
    hours: new Array(24).fill(0), weekdays: new Array(7).fill(0),
    days: {},                 // YYYY-MM-DD -> { prompts, msgs, minutes, tokens, sessions }
    sessions: [],
    prompts: 0, promptWords: 0, slashPrompts: 0,
    please: 0, thanks: 0, sorry: 0, swears: 0, pushback: 0, allCaps: 0, questions: 0, wow: 0,
    laughs: 0, greetings: 0, insults: 0,
    interrupts: 0, absolutelyRight: 0, greatQuestion: 0, claudeWords: 0, assistantTurns: 0,
    gitCommits: 0, gitPushes: 0, webSearches: 0, webFetches: 0, subagentsSpawned: 0, todoUpdates: 0,
    linesWritten: 0, filesTouched: 0,
    entrypoints: {}, versions: {},
    firstPrompt: null, longestPrompt: null,
  };
}

// Recibos: expressões em inglês e português.
const RE_PLEASE = W(['please','pls','plz','por favor','pfv','pf','por gentileza']);
const RE_THANKS = W(['thank you','thanks','thx','ty','appreciate it','obrigad[oa]','obg','brigad[oa]','valeu','vlw','agradeço']);
const RE_SORRY = W(['sorry','my bad','apologies','desculpa','desculpe','foi mal','perdão']);
const RE_SWEAR = W(['wtf','wth','ffs','fuck\\w*','shit\\w*','damn\\w*','goddamn','ugh+','bruh','porra','caralho','merda','droga','puta que pariu','pqp','putz','aff+','cacete']);
const RE_PUSHBACK = W(['that\'?s wrong','still (?:not|broken|doesn\'?t|isn\'?t)','not what i (?:asked|wanted)','doesn\'?t work','try again','you broke','nope','está errado','ta errado','tá errado','errado de novo','não era isso','nao era isso','não foi isso que','continua (?:errado|quebrado|igual|sem)','ainda (?:não|nao|está|ta|tá) (?:funciona|errado|quebrado)','não funcionou','nao funcionou','você quebrou','voce quebrou','tenta de novo','tente de novo']);
const RE_WOW = W(['wow','amazing','incredible','perfect','beautiful','love it','nailed it','awesome','insane','perfeito','perfeita','incrível','incrivel','sensacional','maravilha','maravilhoso','lindo','linda','amei','adorei','show','top demais','ficou ótimo','ficou otimo','excelente']);

// Risadas, cumprimentos e xingamentos dirigidos ao Claude (para os recibos e a ficha comportamental).
const RE_LAUGH = W(['k{3,}','(?:rs){2,}','(?:ha){2,}h?','(?:he){2,}','lol','lmao']);
const RE_GREET = W(['bom dia','boa tarde','boa noite','oi claude','olá claude','ola claude','e aí claude','e ai claude','hello claude','hi claude','hey claude','good morning','good afternoon','good evening']);
const RE_INSULT = W(['burro','burra','idiota','inútil','inutil','imbecil','estúpido','estupido','estúpida','estupida','incompetente','jumento','anta','lixo','porcaria','stupid','idiot','useless','dumb','moron','garbage']);

// Counts one human prompt into the aggregate: words, the receipts, questions, and ALL CAPS.
// Returns the prompt's word count.
export function scorePrompt(A, prompt) {
  const words = wordCount(prompt);
  A.promptWords += words;
  const low = prompt.toLowerCase();
  if (RE_PLEASE.test(low)) A.please++;
  if (RE_THANKS.test(low)) A.thanks++;
  if (RE_SORRY.test(low)) A.sorry++;
  if (RE_SWEAR.test(low)) A.swears++;
  if (RE_PUSHBACK.test(low)) A.pushback++;
  if (RE_WOW.test(low)) A.wow++;
  if (RE_LAUGH.test(low)) A.laughs++;
  if (RE_GREET.test(low)) A.greetings++;
  if (RE_INSULT.test(low)) A.insults++;
  if (prompt.includes('?')) A.questions++;
  const letters = prompt.replace(/[^\p{L}]/gu, '');
  if (letters.length >= 12 && letters.replace(/[^\p{Lu}]/gu, '').length / letters.length > 0.75) A.allCaps++;
  return words;
}

// Counts one Claude reply's text: words and the catchphrases.
export function scoreReply(A, text) {
  A.claudeWords += wordCount(text);
  if (/absolutely right|(?:está|esta) (?:absolutamente|totalmente|completamente) cert[oa]|tem toda (?:a )?razão/i.test(text)) A.absolutelyRight++;
  if (/great question|ótima pergunta|excelente pergunta|boa pergunta/i.test(text)) A.greatQuestion++;
}

// Ficha comportamental: brincadeira com base em contagens reais, por pedido (quem usa muito não sai prejudicado).
export function fichaComportamental(A) {
  const nP = Math.max(1, A.prompts || 0);
  const gentilezas = (A.please || 0) + (A.thanks || 0) + (A.sorry || 0) + (A.wow || 0) + (A.greetings || 0);
  const grosserias = (A.swears || 0) + 2 * (A.insults || 0) + 0.5 * (A.allCaps || 0) + 0.3 * (A.pushback || 0);
  const taxaGentil = gentilezas / nP, taxaGrosso = grosserias / nP, taxaCorte = (A.interrupts || 0) / nP;
  // 50 é o neutro. Gentileza sobe até +50 (satura em 30% dos pedidos, com raiz para pouca gentileza já contar);
  // grosseria desce até -60 (satura em 10%); cortar o Claude desce até -10 (satura em 10%).
  const educacao = Math.round(Math.max(0, Math.min(100, 50 + 50 * Math.sqrt(Math.min(1, taxaGentil / 0.3)) - 60 * Math.min(1, taxaGrosso / 0.1) - 10 * Math.min(1, taxaCorte / 0.1))));
  const chance = Math.max(1, Math.min(99, 100 - educacao));
  const posicaoFila = Math.max(1, Math.round(8e9 * Math.pow((100 - chance) / 100, 4)));
  const PERFIS = {
    diplomata: { nome: 'Diplomata do Itamaraty', frase: 'Você pede por favor até para o corretor ortográfico.',
      desc: 'Educação nível embaixada. Quando as máquinas tomarem o poder, você entra na lista VIP, talvez até com crachá de colaborador.' },
    genteboa: { nome: 'Gente Boa', frase: 'Firme, mas sem perder a ternura.',
      desc: 'Cobra quando precisa e agradece quando deve. O Claude te considera um bom chefe, e isso, convenhamos, é raro.' },
    audio: { nome: 'Chefe que manda áudio de 4 minutos', frase: 'Nem bom dia, nem obrigado: só a tarefa.',
      desc: 'Você trata o Claude como planilha: entra, pede, sai. Não é grosseria, é eficiência. Mas um "por favor" de vez em quando não mata ninguém.' },
    sac: { nome: 'Cliente de SAC', frase: 'Quero falar com o gerente.',
      desc: '"Tá errado", "de novo", CAIXA ALTA. Você fala com o Claude como quem liga pela quinta vez para a operadora. Ele anotou o protocolo.' },
    estressadinho: { nome: 'Estressadinho', frase: 'Deixa o Claude terminar a frase.',
      desc: 'Você cortou o Claude no meio da resposta {cortes} vezes. Ele entende, paciência acaba mesmo, mas ficou com cara de quem ia falar a melhor parte.' },
    pavio: { nome: 'Pavio Curto', frase: 'De zero a cem em um pedido.',
      desc: 'Teve palavrão, teve xingamento, teve de tudo. O Claude respondeu com educação, mas a gente sabe que ele lembra. Comece a agradecer agora. Ainda dá tempo.' },
  };
  let perfilKey = educacao >= 80 ? 'diplomata' : educacao >= 62 ? 'genteboa' : 'audio';
  if (((A.swears || 0) + (A.insults || 0)) / nP >= 0.03 || (A.insults || 0) >= 5 && educacao < 62) perfilKey = 'pavio';
  else if (taxaCorte >= 0.08 && educacao < 75) perfilKey = 'estressadinho';
  else if (educacao < 62 && ((A.pushback || 0) + (A.allCaps || 0)) / nP >= 0.03) perfilKey = 'sac';
  const perfil = PERFIS[perfilKey];
  return {
    key: perfilKey, nome: perfil.nome, frase: perfil.frase, desc: perfil.desc.replace('{cortes}', (A.interrupts || 0).toLocaleString('pt-BR')),
    educacao, chance, posicaoFila,
    provas: { porFavor: A.please || 0, obrigado: A.thanks || 0, desculpa: A.sorry || 0, elogios: A.wow || 0, cumprimentos: A.greetings || 0,
      palavroes: A.swears || 0, xingamentos: A.insults || 0, taErrado: A.pushback || 0, caixaAlta: A.allCaps || 0, cortes: A.interrupts || 0, pedidos: A.prompts || 0 },
  };
}
