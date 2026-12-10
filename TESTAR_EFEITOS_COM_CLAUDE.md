# Testar os efeitos de vídeo do Klipe com o Claude Code (Mac)

Este guia é para o **Claude Code** que está rodando no Mac de quem usa o Klipe. A pessoa
quer ver os 16 efeitos de vídeo do Klipe funcionando neste Mac, num vídeo dela, e mandar o
resultado para quem passou o Klipe comparar. Siga os passos na ordem e fale com ela em
português simples, com acentos, sem termos técnicos.

## Regras (valem do começo ao fim)

- **Senhas, códigos e chaves são da pessoa.** Nunca peça, nunca digite e nunca guarde
  nenhuma delas. Nada de `sudo`.
- **Não mexa no código do Klipe** para "consertar" algo. Ele é atualizado pelo GitHub, e
  uma mudança local trava a atualização. Se algo falhar, mostre a etapa e a mensagem à
  pessoa.
- **Não procure vídeos nas pastas da pessoa por conta própria.** Ela escolhe o vídeo e diz
  onde ele está.
- **Não apague projeto nenhum** sem perguntar.

## Passo 1: o Klipe está instalado?

```bash
ls -d ~/Klipe && uname -m
```

- Se `~/Klipe` não existe, instale antes: leia e siga o guia
  `https://raw.githubusercontent.com/neuroinovatech-lab/Klipe/main/INSTALAR_COM_CLAUDE.md`
  e depois volte aqui, no Passo 3.
- Se `uname -m` disser `x86_64` (Mac **Intel**), avise: sem o MediaPipe, os efeitos que
  põem coisas atrás da pessoa saem sem ela na frente. O teste roda, mas não vai ficar igual.

## Passo 2: atualizar o Klipe

O instalador também atualiza: baixa a versão nova do GitHub e confere o que ela usa, sem
apagar projetos nem ajustes. Leva de 2 a 20 minutos: rode em segundo plano ou com tempo
limite de 40 minutos.

```bash
D="$HOME/Downloads/klipe-instalar"; rm -rf "$D"; mkdir -p "$D"
curl -fsSL "https://raw.githubusercontent.com/neuroinovatech-lab/Klipe/main/mac/Instalar%20Klipe.command" -o "$D/instalar.command"
TERM=dumb KLIPE_SEM_PERGUNTAS=1 KLIPE_NAO_ABRIR=1 bash "$D/instalar.command" < /dev/null
rm -rf "$D"; ls ~/Klipe/tools/demo_efeitos.py
```

A saída tem que ter `KLIPE_INSTALADO_OK` e o `ls` tem que achar o arquivo. Se vier
`KLIPE_FALHA: ...`, consulte a tabela do Passo 3 do guia de instalação
(`INSTALAR_COM_CLAUDE.md`).

## Passo 3: o vídeo

Peça à pessoa:

> Escolha um vídeo seu falando para a câmera, de preferência em pé (vertical), com pelo
> menos 20 segundos. Pode arrastar o arquivo aqui para o chat ou me dizer onde ele está.

- Use o caminho que ela der, entre aspas (nomes de arquivo no Mac costumam ter espaços).
- Os efeitos usam os primeiros 19,75 segundos. Se o começo do vídeo não presta (ela
  arrumando a câmera, por exemplo), pergunte em que segundo começar e use `--inicio`.
- Vídeo deitado também serve: o Klipe corta para vertical pelo meio.
- Se ela quiser, pode mandar um **segundo vídeo** para o fundo da tela verde e para a tela
  do celular (`--fundo`). Sem ele, a tela verde usa um fundo em degradê e o celular mostra
  o próprio vídeo.

## Passo 4: as fontes

Os efeitos escrevem com fontes que **não vêm com o Klipe**. A pessoa baixa e põe na pasta
`~/Klipe/public/fonts/`. Confira o que falta:

```bash
cd ~/Klipe/public/fonts && for f in Gilroy-ExtraBold.ttf Gilroy-Bold.ttf Gilroy-SemiBold.ttf Gotham-Black.otf Montserrat-Medium.ttf Montserrat-SemiBold.ttf playfair-display.bold.ttf playfair-display.bold-italic.ttf BebasNeue-Regular.otf CormorantGaramond-Bold.ttf; do [ -f "$f" ] || echo "falta: $f"; done; echo conferido
```

- Se não faltar nada, siga para o Passo 5.
- Se faltar, mostre a lista à pessoa e abra a pasta para ela (`open ~/Klipe/public/fonts`).
  Ela baixa as fontes e põe os arquivos ali. Gilroy e Gotham são pagas: só quem tem a
  licença. Montserrat, Playfair Display, Bebas Neue e Cormorant Garamond são grátis.
  **Você não baixa fonte nenhuma**: quem escolhe de onde é a pessoa.
- Os nomes têm que ser **exatamente** os da lista. Se ela puser o arquivo com outro nome
  (por exemplo `PlayfairDisplay-Bold.ttf`), copie com o nome da lista, na mesma pasta:
  `cp PlayfairDisplay-Bold.ttf playfair-display.bold.ttf`. Se vier uma pasta `static`
  (Google Fonts), os arquivos certos estão dentro dela.
- Rode a conferência de novo até sair só `conferido`. Se a pessoa preferir testar sem
  alguma fonte, pode: o texto daquele efeito sai na fonte padrão do Mac e fica diferente
  do original.

## Passo 5: montar os 16 efeitos

```bash
cd ~/Klipe && .venv/bin/python tools/demo_efeitos.py --video "CAMINHO DO VÍDEO" --renderizar
```

Acrescente `--inicio 3` (por exemplo) ou `--fundo "CAMINHO"` se for o caso. Leva de 5 a
30 minutos: rode em segundo plano ou com tempo limite de 60 minutos.

Ele corta o vídeo, cria o projeto **demo-efeitos** com os 16 efeitos em sequência, recorta
a pessoa com o MediaPipe, valida, desenha uma folha com um quadro de cada efeito e exporta
o vídeo. Leia o fim da saída:

| Linha | O que fazer |
|---|---|
| `KLIPE_DEMO_EFEITOS_OK demo-efeitos` | Deu certo. Vá para o Passo 6. |
| `KLIPE_DEMO_EFEITOS_FALHA: projeto ja existe` | Já tem um projeto **demo-efeitos**. Pergunte à pessoa se pode refazer (`--substituir`, apaga o anterior) ou use outro nome (`--slug demo-efeitos-2`). |
| `KLIPE_DEMO_EFEITOS_FALHA: video curto demais` | Peça outro vídeo, ou um `--inicio` menor. |
| `KLIPE_DEMO_EFEITOS_FALHA: recorte da pessoa` | Rode o Passo 2 de novo (ele refaz o MediaPipe) e tente outra vez. Se repetir, mostre as últimas linhas à pessoa. |
| `KLIPE_DEMO_EFEITOS_FALHA: ...` | Mostre a etapa e as linhas de cima à pessoa. Não mexa no código. |
| `KLIPE_AVISO: SEM_RECORTE` | Não é erro: Mac Intel ou MediaPipe ausente (Passo 1). |
| `KLIPE_AVISO: FONTES_FALTANDO ...` | Não é erro: faltam essas fontes (Passo 4). O texto delas saiu na fonte padrão. |

## Passo 6: conferir e mostrar

1. **Confira você mesmo a folha** antes de mostrar: abra
   `~/Klipe/public/projects/demo-efeitos/conferencia/folha-efeitos.jpg` (com a sua
   ferramenta de ler arquivos, que mostra imagens). São 16 quadros, 4 por linha, cada um
   com o número e o nome do efeito em vermelho no canto. O 02 (zoom que atravessa) e o 03
   (vertigem) mexem só na câmera: o quadro sai aproximado ou borrado, sem desenho. Nos
   outros 14 tem que aparecer alguma coisa desenhada (manchetes, fundo trocado, celular,
   moldura de câmera, papel recortado, interface, cartões, post, rabisco, adesivo, rótulos
   antes e depois, tela do editor, palavra atrás da pessoa, balões). Quadro desses 14 só com
   o vídeo cru é efeito que falhou: diga qual.
2. **Mostre à pessoa:**

   ```bash
   open ~/Klipe/public/projects/demo-efeitos/conferencia/folha-efeitos.jpg
   open ~/Klipe/public/projects/demo-efeitos/renders/demo-efeitos.mp4
   ```

3. **No Klipe:** abra com o ícone **Klipe** na Mesa (ou `bash ~/Klipe/mac/abrir_klipe.sh`,
   que diz o endereço na última linha) e entre em `<endereço>/p/demo-efeitos`. Cada efeito
   é um item na trilha de títulos, com o número e o nome do efeito: clicar nele abre o
   painel com os textos, que dá para trocar. Os textos que estão lá são de exemplo.

## Passo 7: mandar o resultado

Diga à pessoa para mandar a **folha** (`folha-efeitos.jpg`) e o **vídeo**
(`demo-efeitos.mp4`) para quem passou o Klipe, e mostre os arquivos no Finder:

```bash
open -R ~/Klipe/public/projects/demo-efeitos/renders/demo-efeitos.mp4
```

Junto, mande o fim da saída do Passo 5 (as linhas `ok:` de cada etapa e a última).

## Se der errado

- **Logs do Klipe:** `tail -50 ~/Library/Logs/Klipe/servidor.log`
- **Recorte e MediaPipe:** `tail -30 ~/Library/Logs/Klipe/instalar-recorte.log`
- **Conferência geral do Klipe:** `cd ~/Klipe && .venv/bin/python tools/conferir_instalacao.py`
  (última linha `KLIPE_CONFERENCIA_OK`).
- **Não mexa no código do Klipe.** Mostre o erro à pessoa e sugira que ela avise quem
  passou o Klipe.
