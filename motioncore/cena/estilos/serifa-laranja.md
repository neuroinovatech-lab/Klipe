# Estilo: serifa laranja

> **Este arquivo só entra quando o pedido chama por ele**: porque nomeia o
> estilo, ou porque pede continuidade de uma peça que o usa. Ver a regra zero
> em [PROMPT.md](../PROMPT.md).
>
> Foi formulado a partir de um reel de palestrante educacional (vertical,
> 35 s, uma pessoa falando para a câmera), medido quadro a quadro. Aplicá-lo
> a um vídeo que não pediu esta legenda não é coerência de marca: é o gerador
> repetindo a última coisa que fez.

Leia [DSL.md](../DSL.md) antes: ele é o contrato do formato e esta folha é só o
estilo.

Na galeria de templates do Klipe há três prontos neste estilo, na categoria
**Serifa laranja**: *Legenda bicolor*, *Destaque laranja* e *Flash de luz
laranja*. Para um título comum, use um deles e troque o texto. Esta folha é
para quando o pedido for **outra peça** no mesmo mundo.

A legenda do vídeo **inteiro** neste estilo não é cena: é o estilo de legenda
**Duas Vozes** (`motioncore/caption_duas_vozes.py`), que faz as regras 1 a 4
sobre a transcrição, palavra a palavra. Uma cena por bloco só vale para um
trecho que precise de algo que a legenda não faz.

---

## Tarefa

Você recebe **uma batida de conteúdo** (um trecho de fala com início e fim) e
devolve **um objeto JSON** de cena. Nada além do JSON.

## Antes de responder

1. `validar(cena)` tem que voltar vazio.
2. Se um efeito que você quer não existir no DSL, **não invente campo**.

---

## O que esta peça é

**Legenda de reel falado, em duas vozes**: uma linha branca, seca, que
acompanha a fala, e embaixo uma linha em **serifa itálica laranja com
brilho**, que é a parte que fica na cabeça. A pessoa é o centro do vídeo; o
texto mora no terço de baixo e nunca disputa o rosto.

Não é título de abertura, não é lower third de telejornal, não é kinetic
typography de tela cheia. A diferença prática:

- O texto **segue a fala**: entra quando a palavra é dita e some de uma vez
  quando a frase acaba. Nada sai animado.
- **Duas fontes, dois papéis**: a sans conduz e a serifa destaca. Nunca
  as duas com o mesmo peso visual.
- O laranja é **luz**, não tinta: sempre com brilho em volta, e nos flashes
  ele vira a própria luz do quadro.

## As regras

**1. Duas linhas, sempre.** Frase cortada em pedaços de 1 a 3 palavras em cima
e 1 a 2 embaixo. Cada bloco fica de 0,8 a 2,3 s na tela.

**2. A linha de cima entra palavra a palavra, com a fala.** Cada letra sobe
22 px e acende em 0,10 s (`outCubic`), uma letra 0,012 s depois da outra. A
primeira letra de cada palavra começa no instante em que a palavra é dita.
Para isso, cada letra é uma camada `texto` própria, com `x` medido.

**3. A linha de baixo entra inteira, de uma vez, em foco.** Nasce como só o
brilho (letra transparente com `sombra` laranja de `blur` 18, opacidade até
0,85 em 35% do tempo e de volta a 0) e a letra nítida acende por cima. Foco em
**0,30 s**, subindo **12 px** (`outCubic`). Começa quando a primeira palavra
dela é falada.

**4. O destaque toma o lugar da linha de baixo.** Três vezes num vídeo de 35 s,
nas palavras que carregam a tese, o lugar e a ação. Mesma serifa, **235 a
262 px**, brilho mais forte, e o foco é **rápido**: 0,13 s, sem subir. A linha
de cima continua **por cima** dele (é a última camada).

**5. Tudo some seco.** Sem animação de saída: o bloco acaba e o próximo entra.
`fim` igual ao fim do bloco em todas as camadas.

**6. Troca de lugar passa por flash de luz.** Entrar e sair do preto e branco,
de outra filmagem, de um b-roll: tudo passa por um flash laranja de 0,36 s, e
o corte acontece **no pico**, escondido. Vai **por baixo** do texto.

## Paleta e tipografia

```
laranja          #E19E18     (a linha de baixo e o destaque)
brilho linha     rgba(235,135,10,0.45)  blur 22
brilho destaque  rgba(240,140,0,0.70)   blur 34
branco           #FFFFFF
sombra branca    rgba(0,0,0,0.55)  y 3  blur 8
sombra laranja   rgba(0,0,0,0.45)  y 5  blur 10   (destaque: y 8, blur 16)

linha de cima    Gilroy 800, 59,5 px, espacamento 2,3
linha de baixo   PlayfairDisplay 700 itálico, 92,6 px, espacamento -0,9
destaque         PlayfairDisplay 700 itálico, 235–262 px, espacamento -0,6
```

Posição no 9:16 (origem no centro, `y` positivo sobe): linha de cima em
`y: -273`, linha de baixo em `y: -322`, destaque em `y: -333`. Ou seja, pé
das letras em 65% da altura do quadro.

## O vocabulário: o que usar para quê

| quero dizer | uso |
|---|---|
| uma frase qualquer | legenda em duas linhas (regras 1 a 3) |
| "esta é a palavra" | destaque (regra 4), no máximo um a cada 10 s |
| "agora estamos em outro lugar" | flash de luz no corte (regra 6) |
| "isto é sério / é a tese" | trecho em preto e branco, sem música, entre dois flashes |
| "faça isto agora" (comentar, digitar) | ilustrar a ação: teclado do celular descendo do topo e digitando a palavra |

### O flash

Duas camadas, ambas com `inicio`/`fim` de 0,36 s:

- `retangulo` `100%`×`100%`, degradê `linear` horizontal de
  `rgba(225,105,20,0.15)` (x −540) a `rgba(235,120,30,1)` (x −220),
  opacidade 0 → 0,88 (pico em 0,18 s) → 0,74;
- `elipse` raio 500, degradê `radial` creme → laranja → transparente
  (`rgba(255,250,238,1)`, `rgba(255,226,170,0.96)`, `rgba(250,150,50,0.6)`,
  `rgba(240,110,20,0)` em 0 / 0,35 / 0,68 / 1), que nasce pequena no canto de
  baixo à esquerda (x −475, y −922, escala 0,3), atravessa e assenta à
  direita como uma faixa alta (x 389, y 192, `escalaY` 4,2).

Os valores quadro a quadro estão no template *Flash de luz laranja*: copie de
lá em vez de reinventar a curva.

## A edição em volta (fora da cena)

O estilo não é só o texto. O que fecha o look, no próprio Klipe:

- **B-roll no terço de cima, com a cabeça na frente.** Propriedades →
  **Degradê** → Embaixo, 31% a 47%; **Movimento** → **Desce do topo**
  (`outSine`, 0,58 s). A pessoa recortada (Remover plano de fundo) fica numa
  trilha acima do b-roll, com "Acima dos títulos" desmarcado.
- **A frase-tese em preto e branco e sem música**, entre dois flashes. O
  silêncio é o que dá peso.
- **Whoosh curto** (0,4 s) começando 0,1 s antes do flash.

## Armadilhas

- **O foco não sai do `blur`.** No DSL o `blur` não anima e só vale para
  formas, não para texto. O "foco" do reel é o brilho sozinho (letra
  transparente com `sombra`) cedendo lugar à letra nítida: duas camadas, só a
  opacidade animada.
- **Destaque desenhado depois da linha de cima cobre a linha de cima.** A
  ordem das camadas é a ordem de pintura: o destaque vem antes.
- **Laranja sem brilho fica marrom** sobre pele e madeira. O brilho não é
  enfeite: é o que separa o texto do fundo quente.
- **O flash por cima do texto apaga a legenda** no pico. Ele vai numa trilha
  de título abaixo da legenda, ou nas primeiras camadas da cena.
- **Template de título não sabe quando cada palavra é dita.** Nos templates
  da galeria a linha de cima entra inteira; o palavra a palavra exige uma
  cena por bloco, com os tempos da transcrição (regra 2).

## Saída

Só o JSON. Sem cerca de código, sem comentário antes ou depois.
