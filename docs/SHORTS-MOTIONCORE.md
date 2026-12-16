# Shorts no Klipe

Abra **Shorts** junto de **Cortes**. Selecione um trecho ou use **+ Novo clipe** na posição do cursor. Ajuste o início e o fim, clique no título para abrir o monitor vertical e use o botão de reprodução. Use **Voltar** para retornar à aula.

**Ctrl+S** salva a edição. **Exportar Shorts** processa os cortes marcados da versão salva, com a mesma configuração durante todo o lote. Os MP4 ficam em renders dentro do projeto. A pasta shorts contém as fontes recortadas e as configurações derivadas. Se um item falhar, o painel mostra seu número e o motivo. Os demais continuam.

A janela do corte inclui o primeiro instante e exclui o último. A prévia usa a fonte original com deslocamento de tempo. O render recorta a fonte com FFmpeg. As duas etapas usam timeline_short.py para as faixas. O título da lista serve para identificar o corte. Para inserir texto na imagem, crie um título na timeline.

## Cenas HTML opcionais

Na raiz do Klipe, com Chrome, Playwright e FFmpeg disponíveis, execute o comando abaixo. Use apenas cenas próprias e confiáveis. O servidor não carrega scripts HTML dos projetos.

    node tools/cena-html.cjs tools/exemplo-klipe.html vinheta.mp4 3 1080 1920 30

Os argumentos são arquivo HTML, novo arquivo MP4, segundos, largura, altura e quadros por segundo. Importe o resultado como apoio. Edite o HTML de origem para alterar a cena e gere um novo arquivo. A saída é opaca e sem áudio. Não há edição do DOM dentro da timeline.

O HTML deve ser autocontido e definir window.quadro(t, dados). A função recebe segundos e um objeto com i, frames, fps, seconds, width e height. Ela pode devolver uma Promise. Faça a pose depender de t. As animações CSS são pausadas e posicionadas antes de cada chamada. Use recursos incorporados, sem URLs externas. A pasta tools inclui uma vinheta de exemplo.

## Verificação

    node --test tests/preview-reabrir.test.cjs tests/cortes.test.cjs
    python -m unittest discover -s tests -p test_timeline_short.py

Teste também um corte que começa no meio de um apoio e termina durante uma música. Compare o primeiro e o último quadro, as transições e o volume. Fades que atravessam a borda são encurtados. A curva de ganho pode diferir da original nessa borda. Títulos e zooms recortados podem reiniciar a animação. Verifique esses casos antes da entrega.

## Cena HTML dentro da timeline

No modo Edição de um projeto, posicione o cursor numa faixa de apoio livre e clique em **Cena HTML**. Ajuste a identificação, o título, as cores, o movimento e a duração. Clique em **Inserir na timeline**. Selecione o clipe e use o mesmo botão para editá-lo. Ctrl+S salva a configuração. O editor usa uma cartela local com dois movimentos. HTML personalizado continua disponível pelo comando acima.

O Chrome trabalha somente na preparação de uma cartela nova. Na exportação o Klipe lê o MP4 já gerado em cenas-html. O cache considera o modelo, o motor, o conteúdo, a resolução e os quadros por segundo. Mover a cartela na timeline preserva o arquivo.

Em Shorts, mudar a fonte, o intervalo ou o enquadramento gera outro recorte vertical. Alterar apenas as sobreposições reutiliza a fonte vertical. Preserve os arquivos dentro do projeto ao mover a edição para outro computador.

## Conferir MP4

Pause a timeline principal e escolha **Conferir MP4**. Selecione a exportação completa da mesma edição. O arquivo fica no computador. O painel mostra até nove comparações em resolução reduzida e destaca diferenças médias acima de 3% ou diferenças locais maiores em mais de 2,5% dos pixels. Essa amostragem visual pode sinalizar compressão ou atraso de carregamento. O painel mede o pico e o nível médio (RMS) em até três trechos de áudio. Essas amostras não garantem sincronia nem cobrem todos os quadros. A conferência não faz parte da exportação normal.

## Medir o tempo de reexportação

No ambiente Python do Klipe e com a máquina em condições semelhantes, execute o primeiro comando antes da mudança e o segundo depois dela.

    python tools/medir-render.py --salvar referencia.json
    python tools/medir-render.py --referencia referencia.json

O teste cria uma cena sintética temporária, exporta um Short quatro vezes e compara áudio e vídeo decodificados. A mediana das três repetições é a métrica principal. A tolerância de 5% funciona como alerta de variação. Uma mudança de hardware, driver ou encoder também pode alterar o resultado. O teste é opcional e independente do editor.

## Edição por fala e identidade visual

Em Texto, selecione palavras da transcrição para criar um Short ou animar a fala. Em Shorts, use **Sugerir cortes** para procurar trechos na transcrição salva. As sugestões começam desmarcadas. Revise os limites e salve com Ctrl+S. Nas cenas HTML, escolha as cores e o selo da marca. A órbita 3D carrega Three.js localmente apenas quando usada. Gere a cena antes de exportar.

## Aulas com muitos títulos

O compositor pode agrupar 48 ou mais títulos individuais sem transformações em camadas simultâneas. Para diagnosticar diferenças, defina KLIPE_CAMADAS_MOV=0 antes de iniciar o processo. Isso pode aumentar muito o consumo de memória.
