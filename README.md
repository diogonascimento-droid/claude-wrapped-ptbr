# Claude Wrapped (português do Brasil)

Seu ano com o Claude contado no estilo do Spotify Wrapped. Digite `/claude-wrapped` no Claude Code e ele transforma o histórico que já está no seu computador numa história: horas, modelo favorito, habilidades mais usadas, seu maior dia, os "recibos" e a sua personalidade no Claude, com música própria e um cartão para compartilhar no final.

Com cara de Brasil: o valor do seu ano em reais pelo dólar oficial do Banco Central (e em salários mínimos), quanto custaria um profissional CLT pelas mesmas horas que o Claude trabalhou para você, suas horas extras e feriados com o Claude, o recibo das risadas (kkk, rsrs, haha), uma ficha comportamental que mede a sua educação com o Claude e a chance de ele ir atrás de você quando tiver pernas. Trilha de samba e bossa gerada na hora.

Tudo roda no seu computador. O seu histórico não sai dele: a única conexão é a consulta da cotação do dólar (PTAX) no Banco Central, sem nenhum dado seu. Sem internet, usa uma cotação fixa e avisa. Para forçar uma cotação: `/claude-wrapped --cambio 5,60`.

Projeto não oficial, sem vínculo com a Anthropic ou o Spotify.

## Como instalar

1. Precisa do Node 18 ou mais novo (`node --version`). Se não tiver, instale a versão LTS em nodejs.org.
2. Descompacte a pasta `claude-wrapped` dentro de `~/.claude/skills/` (no Mac: na sua pasta pessoal, abra a pasta oculta `.claude` com Cmd+Shift+. e depois `skills`; crie `skills` se não existir).
3. Abra o Claude Code e digite `/claude-wrapped`.

Atalho pelo Terminal (faz os passos 2 e 3 de uma vez, só falta abrir o Claude Code):

```bash
git clone https://github.com/diogonascimento-droid/claude-wrapped-ptbr ~/.claude/skills/claude-wrapped
```

## Dica: ter o ano inteiro

O Claude Code apaga conversas com mais de 30 dias. Para o próximo Wrapped pegar o ano todo, acrescente isto em `~/.claude/settings.json`:

```json
{ "cleanupPeriodDays": 400 }
```

## Como os números em reais são calculados

- **Valor do ano:** seus tokens × tabela de preços da API da Anthropic × média da PTAX de venda nos seus dias de uso. Sem IOF. Não é o que um assinante pagou.
- **Se o Claude fosse CLT:** horas de trabalho do Claude × custo-hora do profissional do seu gênero principal (salário × 1,51 de encargos ÷ 220 h). Fontes dos salários no código (`CARGOS` em `scripts/wrapped.mjs`). Compara horas, não produtividade.
- **Hora extra:** suas horas com o Claude fora do expediente (seg–sex, 9h–18h) × 5, porque a Anthropic estimou que tarefas com o Claude saem ~80% mais rápidas (nov/2025), × a hora do profissional do seu gênero, com os adicionais da CLT (+50% em dia útil, +100% no fim de semana e feriado, +20% noturno entre 22h e 5h). É quanto você ficaria devendo ao Claude.
- **Tempo de cada slide:** calculado pela quantidade de texto. Toque e segure para pausar.

## Crédito

Versão brasileira feita por Diogo Nascimento · [@sirdiogonascimento](https://instagram.com/sirdiogonascimento)

## Licença

MIT (veja `LICENSE`). Baseado no projeto original de Nate Herk, traduzido e adaptado para português.
