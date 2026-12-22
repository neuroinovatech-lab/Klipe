# Laboratório Klipe

[Execuções no GitHub Actions](https://github.com/neuroinovatech-lab/Klipe/actions/workflows/laboratorio.yml)

Cada envio à `main` e cada pull request iniciam instalações independentes em Windows, Mac Intel e Mac Apple Silicon. Para repetir a bateria manualmente, abra **Actions → Laboratório Klipe → Run workflow**. Cada arquitetura tem seu próprio resultado. Uma máquina indisponível deixa a validação correspondente pendente.

## O que o teste mede

O Mac Apple Silicon usa o instalador padrão com Homebrew. O Mac Intel usa Node 22, Python 3.11 e FFmpeg com FFprobe pré-compilados antes de executar o instalador com `KLIPE_USAR_PATH=1`. Essa opção evita compilar as dependências do Homebrew no Intel e exige as ferramentas no PATH. A instalação dos pacotes do Klipe e a verificação de vídeo rodam nos dois Macs.

- O instalador localiza FFmpeg e FFprobe e testa um MP4 com espaços e acentos no nome. O laboratório injeta caminhos de outro sistema para conferir a recuperação.
- O editor exporta uma cena sintética de um segundo a 24 fps em 1920 × 1080 e 3840 × 2160. O teste exige 24 quadros H.264 decodificáveis e áudio AAC estéreo. Usa CPU para comparar as plataformas em condições semelhantes.
- Uma LUT troca vermelho e azul. Uma máscara do Fusion move partículas com transparência. Em cinco quadros, o teste compara as áreas visíveis do MP4 com o desenho original e a prévia H.264. Exige interseção sobre união acima de 78% em cada amostra.
- Um tom de 440 Hz representa a fala contínua. Um efeito de 1760 Hz toca de 0,50 a 0,75 s. O laboratório mede os dois em janelas de 50 ms e verifica se há saturação.
- Um teste vertical separado exporta em modo automático. O MediaPipe roda quando disponível. A instalação Intel dispensa o MediaPipe. A reinstalação deve preservar um projeto sintético. Os testes do atualizador usam repositórios descartáveis.
- Cada comparação exige a mesma revisão, um relatório do Windows e um do macOS. Os limites são 6 níveis de cor, 2 pixels no centro horizontal da máscara reduzida a 160 × 90, 10% da área visível e 0,004 de amplitude por tom. Os tempos são informativos.

No Windows do GitHub, os testes de lente 3D e redução de ruído usam OpenGL por software com Mesa llvmpipe. A biblioteca fica na pasta temporária do teste e o laboratório confere seu SHA-256 antes de carregá-la. O instalador do usuário mantém o driver original.

O GitHub guarda as medições em `lab.json` por sete dias. Os arquivos de vídeo da cena são temporários. Testes curtos de exportação não medem a fluidez de uma sessão longa em 4K nem a velocidade de uma GPU dedicada.

## Executar localmente

Na raiz do editor, use o Python do ambiente do Klipe e mantenha o Node no PATH.

```sh
python tools/verificar_ffmpeg.py
python tools/laboratorio.py --output output/lab.json
python tools/laboratorio.py --compare relatorios/windows/lab.json relatorios/mac/lab.json
```

O último comando usa os dois relatórios baixados da mesma execução. Para investigar uma falha, abra primeiro a etapa com erro no sistema de origem. Se a máquina falhar antes da exportação, o relatório correspondente também faltará.
