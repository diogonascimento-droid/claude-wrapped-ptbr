# Claude Wrapped (português do Brasil)

Seu ano com o Claude contado no estilo do Spotify Wrapped. Digite `/claude-wrapped` no Claude Code e ele transforma o histórico que já está no seu computador numa história: horas, modelo favorito, habilidades mais usadas, seu maior dia, os "recibos" e a sua personalidade no Claude, com música própria e um cartão para compartilhar no final.

Tudo roda no seu computador. Nada é enviado para fora.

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

## Licença

MIT (veja `LICENSE`). Baseado no projeto original de Nate Herk, traduzido e adaptado para português.
