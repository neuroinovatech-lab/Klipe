# Novidades do Klipe

## AutoEdit: um clique

O botão de faísca na barra da timeline abre o **AutoEdit**. Marque as etapas e
clique em **Rodar**; elas acontecem em ordem:

- **Cortar pausas longas** e **cortar repetições** — quando você fala a frase,
  para e fala de novo, sai a primeira tentativa e fica a última. O vídeo é
  recortado de verdade, mas o original fica guardado e a página **Cut** mostra
  cada corte para você ajustar ou desfazer.
- **Legendas a partir da fala**, em blocos curtos de reel, com a palavra
  falada destacada.
- **Zoom alternado nos cortes**, que disfarça o pulo da emenda.
- **Zoom e som nos destaques**: a abertura, números e palavras fortes.
- **Tratar a voz** (desligado de início): filtro de ruído e volume, que só
  aparece no arquivo final.

### Copiar o estilo de um vídeo

No alto do AutoEdit, em **Estilo**, clique em **Escolher vídeo…** e escolha um
reel já editado — o seu de antes, ou um de alguém cuja edição você quer seguir.
O Klipe mede o vídeo no próprio computador, sem custo:

- os **cortes**, e se cada um troca a imagem ou só aproxima o mesmo plano
  (o "aberto e fechado"), com quanto aproxima e a cada quantos segundos;
- os **flashes de luz** nas viradas e os trechos em **preto e branco**;
- o **som**: se há música por baixo da fala e onde entram **pancadas graves**.

A legenda pede olho: com o Claude conectado (o mesmo dos destaques), ele lê as
folhas de quadros e diz o estilo de legenda do Klipe mais parecido, as cores, a
altura, quantas palavras por vez e quantos destaques o vídeo tem. Sem o Claude,
a ficha fica só com o que foi medido; depois de conectar, **Ler a legenda com o
Claude** faz só essa parte, sem mandar o vídeo de novo.

Com **Copiar o estilo de um vídeo** marcado, as etapas se ajustam à referência e
o **Rodar** aplica o que o AutoEdit sabe fazer: aberto e fechado no ritmo e no
zoom dela (a troca de plano cai numa emenda quando há uma perto, e a emenda no
meio de um plano ganha um ajuste pequeno de zoom), a legenda, o número de
destaques e a pancada grave nos mais fortes. O resumo do fim lista o que ficou
de fora — flash de luz, b-roll, música — para você fazer à mão. **Ver os quadros
lidos** mostra o que foi analisado.

A referência fica na pasta `_estilo-ref` do projeto. Ela vale só para ele e só
quando a caixa está marcada: não vira estilo de biblioteca nem passa para outro
vídeo.

### Legenda Duas Vozes

As legendas que o AutoEdit faz saem no estilo **Duas Vozes**, o mesmo das
legendas de reel com serifa: uma linha branca que acompanha a fala (cada letra
sobe e acende quando a palavra é dita) e, embaixo, o fim do pedaço em serifa
itálica na cor de destaque, com brilho. Nos destaques, a última palavra forte
da frase entra grande, no lugar da linha de baixo — a **palavra de impacto**.

Quem prefere o estilo que o projeto já usa desmarca **No estilo Duas Vozes**,
logo abaixo de **Legendas a partir da fala**. O estilo também está no painel de
legenda, ao lado dos outros, e cada legenda tem a caixa **Palavra de impacto**
para ligar ou desligar a palavra grande nela.

### Destaques escolhidos pelo Claude

Logo abaixo de **Zoom nos destaques** fica **Escolher os destaques com o
Claude**. Ele lê a fala do vídeo e escolhe os momentos que prendem quem assiste
(a afirmação que surpreende, o número, a virada), em vez da regra fixa de
abertura e palavra forte. O resumo mostra cada destaque com o motivo.

Usa a sua assinatura Claude pelo mesmo conector do Lumio (o CLIProxy, que só
atende nesta máquina): não há cobrança por chamada, conta no limite da
assinatura. Se o conector estiver desligado, aparece **Ligar o conector**; se o
login venceu, **Conectar a conta**, que abre o login no navegador. Sem o
Claude, ou se ele não responder, os destaques saem pelas regras, e o resumo
avisa.

Tudo o que entra na timeline sai com **um** Ctrl+Z, e nada é salvo sem você
apertar Save. A primeira vez transcreve a fala (leva cerca de metade da duração
do vídeo, sem placa de vídeo). O detector antigo, que só sugere, continua no
botão **Só detectar e sugerir**.

Também corrigido: o preview não mostrava legenda nos projetos abertos pela
lista, só o arquivo final. E o corte de pausa podia levar junto uma palavra que
a transcrição não tinha marcado; agora a marca para antes de qualquer som.

## B-roll que se move e some em degradê

Selecione um b-roll e veja duas seções novas em Propriedades:

- **Movimento**: keyframes de posição (X, Y) e escala. Ponha o playhead onde
  quer, clique em **+ Keyframe no playhead** e mude os valores da linha. Cada
  linha escolhe como o clipe anda até a seguinte (suave, freia, acelera...).
  Os atalhos **Desce do topo**, **Sobe de baixo** e **Zoom lento** montam os
  movimentos mais comuns de uma vez.
- **Degradê**: o clipe some em cima ou embaixo, numa faixa que você escolhe em
  % da altura dele. O degradê anda junto com o clipe.

É o b-roll "no terço de cima, com a pessoa na frente" dos reels: degradê
embaixo + Desce do topo, e o recorte de pessoa numa trilha acima. O preview e o
arquivo final mostram o mesmo movimento, no mesmo quadro.

## Som e voz criados no computador

Em **Áudio → Criar**: efeitos sintetizados na hora, música instrumental a
partir de uma descrição com **drop no segundo exato** do vídeo, e narração em
português com voz pronta ou com a sua voz. Tudo roda no computador; música e
narração são instalações opcionais, com o custo mostrado antes. O que é gerado
fica dentro do projeto e entra na timeline com Ctrl+Z disponível.

Também corrigido: em Propriedades, o campo **Arquivo** de música e SFX mostrava
o primeiro arquivo da biblioteca quando o áudio do clipe era do próprio projeto.

O gerador antigo de Configurações › Sons saiu. Ele dependia de uma pasta fora
do Klipe, que não vem no download, e por isso não funcionava para quem baixava.
A aba agora tem um botão que abre Áudio → Criar.

Veja [como usar e instalar](SOM-E-VOZ.md).

## Preview sem ciclo infinito de miniaturas

A finalizacao das miniaturas agora ocorre uma unica vez por video. O editor
remove os listeners e cancela capturas pendentes antes de liberar a midia,
evitando que um evento de erro reinicie a finalizacao e redesenhe a timeline
continuamente, mesmo com o projeto parado. Titulos, efeitos e renders nao mudam.
Depois de instalar a correcao, salve o projeto e recarregue o editor.

## Atualizacoes e FFmpeg

- Configuracoes agora tem um painel de atualizacoes pelo GitHub para clones Git
  oficiais. Alteracoes locais, conflitos e caminhos de projetos interrompem a
  operacao sem descarte de dados.
- Atualizacoes de dependencias/Desktop usam `Atualizar Klipe.bat`, com o Klipe
  fechado. Instalacoes por ZIP continuam com o fluxo manual.
- FFmpeg/FFprobe 9.0.2 instalados em pasta versionada, com checksum e backup de
  caminhos. O render nao usa mais `-filter_complex_script`, removido no FFmpeg 9.

Veja [as instrucoes e os limites do atualizador](ATUALIZACOES.md), incluindo os
resultados locais de desempenho e como voltar ao FFmpeg anterior.

[Apresentação](../README.md) · [Primeiros passos](PRIMEIROS-PASSOS.md) · [Instalação](INSTALACAO.md)

## Atualização de 11 de outubro de 2026

| Novidade | Para que serve | Onde usar |
| --- | --- | --- |
| Desktop Windows | Abre o Klipe em janela própria, sem depender de uma aba do navegador. | Atalho Klipe Desktop ou Klipe Desktop.bat |
| Marca oficial no Desktop | Usa o símbolo do editor na janela, no executável e no atalho, em múltiplos tamanhos. | Instalação atualizada do Desktop |
| Instalador integrado | Prepara Node, Python, FFmpeg, ambientes do editor, recorte e Desktop. | Instalar Klipe.bat |
| Fechamento sem bloquear a janela | Verifica alterações não salvas fora do evento que fecha a interface. Mantém o aviso antes de descartar alterações. | Botão de fechar do Desktop |

## Outros recursos recentes

- **Posição e escala no vídeo principal:** controles por clipe para reenquadrar em Propriedades → Vídeo → Básico.
- **Remover fundo em Propriedades:** o recurso fica em Vídeo → Recorte, junto ao clipe selecionado.
- **Dois modos de composição:** Remover cenário cria fundo e pessoa separados; Pessoa na frente dos títulos conserva o cenário e permite texto atrás do corpo.
- **Limpeza e suavidade:** ajustes de máscara com geração e aplicação explícitas. Alterar o ajuste exige gerar novamente.
- **Correções do preview:** sincronização do recorte com o vídeo, incluindo mudanças de tempo e proteção durante carregamento das camadas.
- **Pasta de render:** seleção pelo diálogo de pastas do sistema, com destino indicado no painel de exportação.
- **Edição assistida externa:** o chat permanece na conversa com o agente. O painel interno de assistente foi retirado do editor; as ferramentas locais continuam disponíveis.
- **Skill e AGENTS.md no repositório:** instruções para o agente preservar o projeto, manter elementos editáveis e conferir preview e render.

## O que não mudou

Save continua manual. O projeto editável precisa de configuração e mídias; MP4
é a entrega final, não um substituto da timeline. Desktop e navegador utilizam
o mesmo editor, e o navegador continua disponível.

O ZIP público não leva projetos de clientes.

## Limites desta versão

- Desktop disponível para Windows; macOS mantém o fluxo de navegador.
- O executável precisa da pasta instalada e de suas dependências. Ainda não há um instalador offline autossuficiente ou assinatura digital.
- Recorte automático não equivale a rotoscopia perfeita. Há restrições de timeline e de transformação descritas no guia de primeiros passos.
- Modelos e dependências exigem download na preparação; integrações com serviços externos têm configuração e condições próprias.
- O desempenho varia conforme o hardware e a complexidade do projeto.

Para atualizar, salve, feche e faça backup antes de seguir o
[passo a passo de atualização](INSTALACAO.md#abrir-e-atualizar).
