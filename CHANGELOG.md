# Changelog

Todas as mudanças relevantes do Klipe serão registradas neste arquivo.

O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/)
e o projeto usa versionamento semântico quando uma versão é distribuída.

## [Não publicado]

### Adicionado

- Áudio → Criar: efeitos sintetizados, música com drop no segundo exato (ACE-Step 1.5) e narração com voz pronta ou clonada (Qwen3-TTS), gerados no computador
- Instaladores opcionais `tools/setup_musica.py` e `tools/setup_voz.py`, com `--custos`
- B-roll com movimento e degradê: keyframes de posição e escala (com atalhos "Desce do topo", "Sobe de baixo" e "Zoom lento") e máscara em degradê em cima ou embaixo, no painel de Propriedades. O render assa o b-roll animado com as mesmas contas do preview (`motioncore/broll_anim.py`)
- AutoEdit (botão de faísca na barra da timeline): marca as etapas e roda em ordem — corta pausas e repetições (a frase dita de novo), refaz as legendas pela fala em blocos curtos, alterna zoom nas emendas, dá zoom e som nos destaques e, se pedido, trata a voz. O corte grava o vídeo (o original fica guardado; a página Cut mostra e desfaz); o resto entra na timeline numa entrada só do Ctrl+Z. O detector antigo continua em "Só detectar e sugerir"
- AutoEdit com o Claude: os destaques (onde entram zoom forte e som) podem ser escolhidos pelo Claude da sua assinatura, pelo mesmo CLIProxy local do Lumio (127.0.0.1:8317, `claude-local.js`). O painel mostra a conexão e oferece "Ligar o conector" e "Conectar a conta" (o login é feito no navegador; o Klipe não vê senha nem token). Opus 5.5, com o Opus 5 de reserva quando o conector ainda não aceita o novo. Sem o Claude, ou se ele não responder, os destaques saem pelas regras de antes, e o resumo diz quem escolheu
- Legenda "Duas Vozes": linha branca que acompanha a fala letra a letra e, embaixo, o fim do pedaço em serifa itálica na cor de destaque, com brilho. Na legenda marcada "Palavra de impacto" (Propriedades da legenda), a última palavra forte entra grande no lugar da linha de baixo. Medida na legenda do reel de referência e conferida pixel a pixel contra ela (`motioncore/caption_duas_vozes.py`); preview e render saem do mesmo desenho
- AutoEdit: as legendas novas saem no estilo Duas Vozes (opção marcada logo abaixo de "Legendas a partir da fala"; desmarcada, fica o estilo do projeto), e a legenda de cada destaque ganha a palavra de impacto
- AutoEdit: copiar o estilo de um vídeo já editado. Escolha o reel em **Estilo → Copiar o estilo de um vídeo**: o Klipe mede, de graça e no computador, os cortes (e se cada um troca a imagem ou só aproxima o mesmo plano, com quanto e para onde), os flashes de luz, trechos em preto e branco, a música por baixo da fala e as pancadas graves; o Claude da assinatura lê a legenda nas folhas de quadros (estilo, cores, altura, palavras por vez) e quantos destaques há. O AutoEdit aplica o que sabe fazer — aberto e fechado no ritmo e no zoom da referência, a legenda, o número de destaques, a pancada grave — e lista o que ficou de fora. A referência fica na pasta `_estilo-ref` do projeto e não passa para outros vídeos
- Estilo "serifa laranja" na biblioteca: três templates de título na categoria Serifa laranja (Legenda bicolor, Destaque laranja e Flash de luz laranja) e a ficha `motioncore/cena/estilos/serifa-laranja.md` para o gerador de motion
- Efeitos de vídeo como itens da timeline (`style: "efeito"`, aba Texto da biblioteca): o motor `motioncore/efeitos/` desenha no próprio vídeo — coisa atrás e em volta da pessoa, fundo trocado ou refeito, câmera virtual, contorno da silhueta. Cada item tem tipo e textos editáveis no painel; preview e render saem do mesmo desenho. Os textos padrão são marcadores neutros
- Recorte da pessoa para os efeitos pelo MediaPipe do próprio Klipe, sem camada na timeline: `skills/klipe-editor/scripts/recorte_pessoa.py` recorta só os trechos que os efeitos usam e registra em `efeitoMascaras`; `retocar` corrige uma área entre dois segundos e `voltar` desfaz. Campo `recorte_borda` em qualquer efeito encolhe ou alarga o recorte
- `skills/klipe-editor/scripts/quadro_efeito.py` mostra um instante com os efeitos e o recorte sobre magenta, com grade de coordenadas; o validador avisa efeito sem recorte e tipo inexistente; `CLAUDE.md` aponta o Claude Code para as regras e a skill
- Remover fundo: limpeza opcional dos pedaços soltos de fundo (`islands` em `tools/assistant_vision.py`), desligada no painel e ligada no recorte dos efeitos
- Instalação no Mac pelo Claude Code (`INSTALAR_COM_CLAUDE.md`) ou com dois cliques (`mac/Instalar Klipe.command`): Homebrew, Node 22, Python 3.11, FFmpeg, clone em `~/Klipe`, recorte MediaPipe e ícone na Mesa; `mac/abrir_klipe.sh` liga e abre; `tools/conferir_instalacao.py` confere edição, recorte e render; o GitHub Actions instala e exporta num Mac Apple Silicon a cada pull request
- MediaPipe completo: além do recorte da pessoa, mãos (21 pontos e 7 gestos), corpo (33 pontos), rosto (pontos e 52 expressões), objetos (80 tipos), recorte do objeto apontado e sons (521 tipos), com os modelos oficiais do Google em `models/mediapipe/` (`tools/mediapipe_modelos.py`, baixados pelo instalador)
- `skills/klipe-editor/scripts/rastreio.py`: analisa o vídeo, mostra os pontos no quadro como aparece na tela, faz um b-roll ou um PNG seguir um ponto (keyframes que respeitam o zoom e a transformação do vídeo) e lista gestos, expressões, objetos e sons no tempo; guia em `references/mediapipe.md`
- Render no Mac e no Linux: o overlay dos títulos não quebra mais com "flush of closed file"
- Demonstração dos 16 efeitos num vídeo seu: `tools/demo_efeitos.py --video <arquivo> --renderizar` monta o projeto, recorta a pessoa, desenha uma folha com um quadro de cada efeito e exporta; `TESTAR_EFEITOS_COM_CLAUDE.md` guia o Claude Code do Mac pelo teste
- O servidor acha o `.venv` da própria pasta (no Mac, antes do conda); o aviso de atualização com dependências novas diz o que fazer no Mac
- Identidade visual e documentação profissional do repositório
- Templates de issues e pull requests
- Verificação automática de sintaxe e arquivos JSON

### Corrigido

- Ctrl+Z depois do AutoEdit voltava as legendas mas deixava o estilo novo e a legenda ligada; o passo agora guarda os dois
- Diálogo do AutoEdit no tema claro: os nomes das etapas saíam escuros sobre o fundo escuro
- Propriedades de música e SFX mostravam outro arquivo quando o áudio do clipe era do próprio projeto
- Preview não mostrava legenda em projeto aberto por /p/<projeto>: o motor lia a duração e o tamanho do config global (de outro projeto, ou vazio) e devolvia o pedaço de legenda vazio. Agora lê o do projeto da aba, como o render
- Corte de pausa comia palavra que o Whisper não marcou (no ensaio, "A média" entre "verdade" e "não"): a marca agora para antes de qualquer som alto
- Aplicar cortes numa aba /p/<projeto> lia e gravava o config global; exigia placa NVIDIA (agora cai para x264) e a transcrição na placa (agora cai para a CPU); apagava as legendas, que agora voltam da transcrição pelo mapa dos trechos mantidos
- "Restaurar do Áudio" descartava a frase inteira quando o começo dela tinha sido cortado; agora fica o que sobrou
- Miniatura da galeria de templates saía vazia quando a cena acabava antes de 2,4 s (um flash, por exemplo)

### Removido

- Gerador de SFX em Configurações › Sons, que dependia de uma pasta fora do Klipe (`ferramentas/gerador_sfx/`). A aba agora leva para Áudio → Criar

## [1.0.0] - 2026-09-09

### Adicionado

- Timeline multipista no navegador
- MotionCore em Python/Skia
- Render final com FFmpeg
- Projetos isolados e salvamento manual
- Launchers para Windows e macOS
