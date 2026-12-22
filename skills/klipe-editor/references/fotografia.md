# Fotografia e cor

Aplique estas preferências aos projetos e prompts de vídeo desta instalação. O estilo pedido para a cena e o material real orientam a decisão. Use o [guia de fotografia cinematográfica da Shootify](https://shootify.store/blogs/guide/how-to-make-videos-look-cinematic) como referência estética. Não envie arquivos, imagens ou dados do projeto ao site.

## Primeiro a base, depois os enfeites

Em toda edição, conclua a ordem de tratamento abaixo em **todos os planos** antes de criar ou aplicar transições, títulos, letras, legendas, zooms, ilustrações, efeitos visuais ou sonoros. Em projetos existentes, isole a imagem para a conferência sem apagar camadas ou reaplicar correções já aprovadas.

- Analise cada câmera e cada mudança de luz separadamente. Use o mesmo plano de referência para comparar o rosto, os brancos da roupa e as cores do cenário. Corrija o excesso de brilho da testa e as sombras fechadas conforme o material de cada câmera. Confira os canais RGB e ajuste matiz, saturação e valor (HSV) de forma seletiva.
- Reduza o ruído antes da nitidez. Confira pele, olhos, fios, tecido e fundo a 100% e em movimento. Aumentar a resolução por si só não recupera detalhes. Preserve a identidade e sinalize o que a gravação perdeu.
- Confira a prévia limpa de todos os planos e os dois lados de cada corte. Se houver salto de luz ou cor, ruído excessivo, perda de textura, halos ou sombras artificiais, volte ao tratamento. Só avance quando o conjunto estiver limpo, natural e harmônico dentro dos limites da fonte.
- Durante a composição, preserve a base conferida. Evite escurecer a testa, o rosto ou faixas da imagem para destacar textos. Compare o resultado com a base limpa antes de entregar.

## Planejamento e prompts de vídeo

- Identifique a emoção da cena e o que deve chamar a atenção. Especifique a direção, a intensidade e a suavidade da luz principal, o preenchimento das sombras e as fontes visíveis no ambiente. Evite estourar a pele e as luminárias.
- Posicione a pessoa e a câmera para dar profundidade. Distinga primeiro plano, sujeito e fundo por distância, luz e contraste. Preserve os elementos que contam a história. Em material já gravado, respeite a composição e o enquadramento.
- Escolha uma paleta de referência. Mantenha a direção da luz, os tons de pele e a relação entre sombras e altas luzes coerentes nos cortes. Registre mudanças motivadas pela narrativa.

## Ordem do tratamento

1. Verifique fonte original, perfil da câmera, faixa de sinal e espaço de cor. Confirme a transformação técnica para Log ou HDR antes de aplicar um perfil SDR. Evite repetir uma conversão já feita.
2. Escolha um plano de referência. Equilibre exposição e balanço de branco, preserve detalhe nas sombras e luzes e harmonize contraste e cor entre câmeras. Compare o final de cada plano com o início do próximo.
3. Preserve identidade, anatomia, idade, expressão, pele, cabelo, olhos, dentes, lábios, unhas, anéis e roupa. Uniformize desvios de cor com moderação e mantenha poros, pintas, rugas e trama dos tecidos. Dispense alisamento e reconstrução facial.
4. Quando necessário, separe pessoa e fundo com uma máscara suave e estável. Confira fios, dedos, acessórios e movimentos contra luz forte. Reduza o ruído espacial e temporal com maior intensidade no fundo. Diminua o histórico nas regiões móveis. Aplique nitidez moderada na pessoa após a limpeza, sem halos, rastros ou cintilação.
5. Finalize com gradação sutil adequada à cena. Preserve as cores dos objetos e as fontes de luz existentes. Verifique a intensidade e a compatibilidade das LUTs e use grão apenas se fizer sentido. Para o cenário de estúdio compatível, siga [Estúdio azul e âmbar](estudio.md). Em outros ambientes escolha a paleta local.
6. Trabalhe em alta precisão. Em degradês suaves, use dithering antes da quantização. Para a fonte tratada, preserve duração, resolução, FPS, áudio e sincronia. Prefira HEVC Main 10 em Rec.709 para a entrega SDR compatível. Respeite a edição e o formato solicitado na exportação da timeline.

## Escolha do acabamento

Use também o [guia de LUTs de película da Shootify](https://shootify.store/blogs/guide/best-film-luts). Escolha a intenção primeiro. Em vídeos de estúdio, prefira a combinação **cinema moderno + documentário natural**. Procure profundidade limpa, pele fiel, contraste moderado, cores distintas e luminosidade suave. Respeite o estilo solicitado para cada produção.

| Direção | Uso sugerido | O que conferir |
|---|---|---|
| Cinema moderno (Modern Cinematic) | Estúdio, publicidade, conteúdo de marca | Contraste definido e cores bem separadas. Confira se o fundo preserva a atenção no rosto. |
| Documentário natural (Natural Documentary) | Entrevistas, aulas, múltiplas câmeras | Exposição coerente e cor discreta. Compare os tons de pele entre planos. |
| Impressão clássica (Classic Film Print) | Linguagem de película | Pretos ricos e contraste entre cores quentes e frias. Preserve detalhes da roupa escura. |
| Vintage quente (Warm Vintage) | Memórias e cenas nostálgicas | Médios acolhedores e contraste suave. Evite amarelar os brancos ou alaranjar a pele. |
| Dramático em pouca luz (Moody Low-Key) | Retratos dramáticos e cenas noturnas | Direcione o olhar com a luz. Preserve a leitura das sombras e o contorno do rosto. |

Confira a **transição das altas luzes** (highlight roll-off). A passagem dos médios ao brilho da testa, de janelas e abajures deve ser progressiva. Verifique os canais RGB, preserve as altas luzes ainda registradas e evite um branco chapado. Não prometa recuperar detalhe que foi perdido na captura. Mantenha saturação controlada e separação de cores sem forçar azul ou laranja onde não existem. Confira a pele para evitar desvios para laranja, vermelho ou magenta.

### Seleção e avaliação de LUTs

- Confirme a entrada e a saída esperadas, incluindo a curva de gama e o espaço de cor da câmera. Confira se a imagem já foi normalizada. Aplique a transformação técnica necessária uma vez e preserve sua intensidade.
- Diferencie uma LUT criativa inspirada em filme de uma emulação de negativo ou de cópia positiva. A primeira sugere uma estética. As últimas dependem da etapa e da codificação previstas pelo fabricante. Uma referência como Kodak 2383 pode exigir Cineon Film Log. Não presuma compatibilidade direta com Rec.709 ou Log de câmera.
- Teste o acabamento nas imagens reais. Compare o plano de referência, um quadro com rosto e outro de luz diferente. Comece com intensidade criativa baixa e ajuste até o mínimo necessário. Se a LUT alterar a pele ou apagar sombras, reduza o efeito ou descarte-o. Confira o corte e o movimento.
- Uma LUT .CUBE trabalha com valores de cor. Grão de película, difusão óptica e halation (halo suave junto a luzes intensas) precisam de operações separadas. Deixe esses efeitos desligados por padrão. Se a cena pedir, teste-os com moderação e preserve cílios, fios e poros. Nunca confunda halo de película com falha de máscara.
- Em Ajuste → Básico → Fotografia e cor, consulte o guia local ou os dois artigos de referência. Em Vídeo com IA, escolha a direção e use Inserir orientação de fotografia para editar o texto antes de gerar. O seletor orienta a descrição. O perfil Estúdio azul e âmbar continua sendo o tratamento de imagem independente e reversível.

### Câmeras e conferência da entrega

- Em Sony FX3 e A7S III, distinga S-Log3 com S-Gamut3.Cine ou S-Gamut3, HLG e S-Cinetone. Um número de perfil pode ter sido personalizado. Em Canon Log 3 confira o espaço de cor associado. Na GH5, diferencie V-Log L, Cinelike D e perfis comuns. Identifique o modo exato também em drones. Não escolha a conversão pela marca nem pela aparência lavada. Se faltarem dados, comunique a incerteza e preserve a fonte.
- Confira se a visualização na câmera, o programa de origem ou o arquivo intermediário já incluía transformação. Registre o perfil, as conversões, a ordem, a intensidade e o quadro de referência. Ao reutilizar a receita, equilibre por plano. Uma LUT não transporta máscaras, nitidez ou histórico temporal.
- Se o projeto pedir grão, compare 35 mm discreto, 16 mm intermediário e 8 mm mais evidente de acordo com a textura real. Confira na resolução final e no arquivo comprimido. Evite padrões repetidos, bandas ou perda de leitura da pele. Não introduza grão no perfil de estúdio aprovado.
- Consulte o [guia por assunto](shootify.md) para casos específicos, filtros de câmera e verificações de som e entrega. A versão com busca fica em Fotografia e cor → Guia de edição. As sugestões complementam o pedido do usuário e não autorizam compras, envio de material, criação de novas cenas ou alteração de áudio.

## Base automática por câmera e referência do quadro A

A preferência visual é o quadro A aprovado. Mantenha as cores vivas e separadas, a pele natural e as altas luzes suaves. Para o estúdio compatível, preserve azul profundo, cabelo acobreado, blusa vinho e abajur quente. Compare no mesmo espaço de exibição. Em outros ambientes, realce seletivamente as cores já presentes, com menos intensidade em pele, neutros e tons já saturados.

- O Klipe inicia a análise em segundo plano na importação. Em novos projetos ou ao importar o vídeo principal, o primeiro arquivo vai para a V1 e os demais ficam na biblioteca. Para acrescentar outra fonte sem substituir a primeira, use Mídia → Biblioteca → Base de imagem → + Câmera.
- Cada arquivo local ganha uma versão tratada separada. Na mesma fonte, a análise procura cortes e usa parâmetros estáveis por plano. A primeira câmera serve de referência para aproximar exposições e cores compatíveis. Isso não sincroniza os ângulos nem decide os cortes da montagem. A separação é estimada por cor, detalhe e movimento. No estúdio compatível, o recorte também usa o mapa de luz e a referência temporal.
- Consulte Base de imagem e confira visualmente a 100% antes de acrescentar efeitos. Veja o rosto, os fios, as mãos e os dois lados dos cortes. Não empilhe LUTs de conversão ou tratamentos sobre as cópias base-camera. Para comparar, use Voltar ao original ou Usar tratamento em cada câmera. Salve manualmente a escolha no projeto.
- Sinalize perfis incertos. Etiquetas de cor ausentes podem exigir confirmação da gravação. Uma câmera identificada como Log, material incompatível ou falha na verificação deve manter o original disponível para revisão. Confira brilho e cor na conversão de HDR para SDR. Não presuma que um programa detecta todo Log, tratamento anterior ou troca de câmera.
- A fila trabalha sobre as fontes inteiras. Para uma prova de até 10 segundos, limite a soma das durações ANTES de importar. Preserve os projetos em andamento. Evite reimportar para reaplicar um visual que já foi aprovado.

## Validação econômica

Ao testar um tratamento, use um projeto isolado e uma amostra de até 10 segundos. Para processos que leem a fonte inteira, limite a mídia de teste antes de iniciar. Inclua movimento e uma transição de luz quando disponíveis. Compare os mesmos instantes na fonte, prévia e saída, em tamanho real e em reprodução normal. Confira a continuidade, a textura e o áudio. Preserve as configurações existentes, o original e a possibilidade de reverter. Esse limite vale para a prova, não para a entrega solicitada.
