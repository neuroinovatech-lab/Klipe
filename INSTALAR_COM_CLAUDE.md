# Instalar o Klipe com o Claude Code (Mac)

Este guia é para o **Claude Code** que está rodando no Mac de quem vai usar o Klipe.
A pessoa pediu para você instalar. Siga os passos na ordem e fale com ela em português
simples, com acentos, sem termos técnicos.

## Regras (valem do começo ao fim)

- **Senhas, códigos e chaves são da pessoa.** Nunca peça, nunca digite e nunca guarde a
  senha do Mac nem chave de API nenhuma. Se a pessoa colar uma chave ou senha no chat,
  peça que ela cole direto na tela do Klipe (**Configurações**) e não repita o valor.
- **Nada de `sudo`.** O que precisa da senha do Mac (só o Homebrew), a própria pessoa
  roda no app **Terminal** (fora do Claude). Você dá o comando pronto e espera ela dizer
  "pronto".
- **Não instale Xcode, git, Node nem Python por fora.** O instalador cuida do que precisa.
  Neste guia, use só `curl` e `bash`, que todo Mac já tem.
- Instalar de novo por cima **não apaga nada**: projetos, vídeos e ajustes ficam como estão.
- **Não mexa no código do Klipe** para "consertar" algo. Ele é atualizado pelo GitHub, e
  uma mudança local trava a atualização. Mostre o erro à pessoa.

## Passo 1: conferir o Mac

```bash
sw_vers -productVersion; uname -m
ls /opt/homebrew/bin/brew /usr/local/bin/brew 2>/dev/null
ls -d ~/Klipe 2>/dev/null && for p in 3002 3003 3004 3005; do curl -s --max-time 2 http://127.0.0.1:$p/ | grep -q Klipe && echo "Klipe aberto na porta $p"; done
```

- Se não for Mac (`sw_vers` não existe), pare e diga que este instalador é só para Mac.
- Se `uname -m` disser `x86_64`, o Mac é **Intel**. Explique antes de seguir: o Klipe edita
  e exporta normalmente, mas o **MediaPipe** só existe para Mac com chip Apple (M1 em
  diante). Sem ele não há recorte da pessoa (Remover fundo e os efeitos que põem coisas
  atrás dela) nem rastreio de mãos, rosto, corpo, objetos e sons. Pergunte se quer instalar
  mesmo assim.
- Se `~/Klipe` já existe, **o Klipe já está instalado**. Rodar o Passo 3 de novo atualiza
  e repara sem apagar nada.

## Passo 2: Homebrew (só se o `ls` acima não achou o `brew`)

O Homebrew pede a senha do Mac, então quem roda é a pessoa. Diga:

> Preciso que você instale uma ferramenta chamada Homebrew. Abra o app **Terminal**
> (Cmd + Espaço, digite Terminal, Enter), cole a linha abaixo e aperte Enter. Ele vai
> pedir a senha do Mac, a de ligar o computador. Ao digitar, nada aparece na tela: é
> normal. Pode levar uns 10 minutos. No fim, me diga "pronto".
>
> `/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"`

Quando ela disser "pronto", confira de novo com o `ls` do Passo 1.

## Passo 3: baixar e instalar

O instalador baixa o Klipe do GitHub para `~/Klipe` e instala o que ele usa. Leva de 10 a
30 minutos: rode em segundo plano ou com tempo limite de 40 minutos.

```bash
D="$HOME/Downloads/klipe-instalar"; rm -rf "$D"; mkdir -p "$D"
curl -fsSL "https://raw.githubusercontent.com/neuroinovatech-lab/Klipe/main/mac/Instalar%20Klipe.command" -o "$D/instalar.command"
TERM=dumb KLIPE_SEM_PERGUNTAS=1 bash "$D/instalar.command" < /dev/null
```

Leia o fim da saída:

| Linha | O que fazer |
|---|---|
| `KLIPE_INSTALADO_OK` | Deu certo. Vá para o Passo 4. |
| `KLIPE_FALHA: PRECISA_HOMEBREW` | Volte ao Passo 2. |
| `KLIPE_FALHA: ALTERACOES_LOCAIS` | Alguém mudou o código em `~/Klipe`. Não apague nada: mostre `git -C ~/Klipe status` à pessoa e sugira avisar quem passou o Klipe. |
| `KLIPE_FALHA: PASTA_OCUPADA` | Já existe uma pasta `~/Klipe` que não veio do GitHub. Não apague: pergunte o que é. Para instalar em outra pasta, ponha `KLIPE_HOME="$HOME/Klipe-novo"` antes do `bash`. |
| `KLIPE_FALHA: ...` | Mostre a mensagem à pessoa e consulte **Se der errado**, no fim. |
| `KLIPE_AVISO: RECORTE_INDISPONIVEL_INTEL` | Não é erro: Mac Intel, sem recorte da pessoa (Passo 1). |

## Passo 4: conferir que edita e exporta

```bash
cd ~/Klipe && .venv/bin/python tools/conferir_instalacao.py
```

Leva de 1 a 5 minutos. Ele monta um projeto de teste com um vídeo sintético e dois
efeitos, faz o recorte, roda os modelos do MediaPipe (mãos, corpo, rosto, objetos e
sons), desenha um quadro e exporta um vídeo, e depois apaga o projeto de teste. A última linha tem que ser `KLIPE_CONFERENCIA_OK`. Se vier
`KLIPE_CONFERENCIA_FALHA`, mostre a etapa à pessoa e consulte **Se der errado**.

## Passo 5: projetos que a pessoa recebeu (se houver)

Se a pessoa recebeu um projeto pronto de outro Klipe (uma pasta ou um `.zip` com
`edit_config.json` e os vídeos dentro), ele vai para `~/Klipe/public/projects/<nome>/`.
O nome da pasta é o nome do projeto. Depois confira:

```bash
cd ~/Klipe && .venv/bin/python skills/klipe-editor/scripts/validate_project.py public/projects/<nome>/edit_config.json
```

Tem que terminar em `OK`. Se avisar `has no person cutout`, gere o recorte:
`.venv/bin/python skills/klipe-editor/scripts/recorte_pessoa.py gerar public/projects/<nome>/edit_config.json`.
O projeto abre em `http://127.0.0.1:<porta>/p/<nome>`.

## Passo 6: arrumar e avisar

```bash
rm -rf "$HOME/Downloads/klipe-instalar"
```

Diga à pessoa, em poucas linhas:

- **Para abrir:** o ícone **Klipe** na Mesa. Ele liga o Klipe e abre no navegador.
- **Editar com o Claude:** no app do Claude, abra o Claude Code na pasta **Klipe** (a pasta
  `Klipe` dentro da pasta pessoal). Ali o Claude já sabe usar o Klipe: cortes, títulos,
  efeitos, recorte, objetos que seguem a mão ou o rosto, gestos e sons, e render. É só
  pedir.
- **Atualizações:** no Klipe, **Configurações › Atualizações › Verificar atualizações**.
  Se o aviso disser que a versão também muda dependências, é só pedir ao Claude para rodar
  o Passo 3 deste guia de novo.
- **Chaves opcionais** (Pexels, Gemini, Higgsfield): só se a pessoa quiser esses recursos.
  Ela mesma cola em **Configurações**.

## Se der errado

- **Logs do Klipe:** `tail -50 ~/Library/Logs/Klipe/servidor.log`
- **Logs da instalação:** `ls ~/Library/Logs/Klipe/` (`instalar-brew.log`,
  `instalar-npm.log`, `instalar-pip.log`, `instalar-recorte.log`)
- **Rodar o instalador de novo** (Passo 3) resolve a maioria dos problemas e não apaga
  projetos.
- **Abrir sem o ícone:** `bash ~/Klipe/mac/abrir_klipe.sh` (a última linha diz o endereço).
- **Portas:** o Klipe usa a primeira livre entre 3002 e 3010, e o desenhista do preview
  usa a 3011. Se outro programa estiver nelas, ele desvia sozinho.
- **Não mexa no código do Klipe.** Mostre o erro à pessoa e sugira que ela avise quem
  passou o Klipe.
