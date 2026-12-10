# Som e voz criados no computador

[Apresentação](../README.md) · [Primeiros passos](PRIMEIROS-PASSOS.md) · [Instalação](INSTALACAO.md) · [Novidades](NOVIDADES.md)

Em **Áudio → Criar** o Klipe faz três coisas sem mandar nada para a internet:

| | O que faz | Precisa instalar? |
| --- | --- | --- |
| **Efeito** | whoosh, impacto, riser, glitch, batida de coração e mais 8 sons sintetizados | Não. Sai na hora, sem placa de vídeo |
| **Música** | trilha instrumental a partir de uma descrição, com drop no segundo que você escolher | Sim, uma vez (ACE-Step 1.5) |
| **Narração** | fala em português a partir de um texto, com voz pronta ou com a **sua** voz | Sim, uma vez (Qwen3-TTS) |

O arquivo gerado vai para dentro do projeto (`projects/<projeto>/audio/`). Você
ouve antes, e só entra na timeline quando aperta **Pôr na timeline**. Como em
todo o editor, nada é salvo até o **Save**, e um **Ctrl+Z** desfaz a inserção
inteira (música, riser e impacto juntos).

## Efeito

Escolha o som, a duração e uma variação. O botão ↻ sorteia outra variação do
mesmo som. Vai para a primeira trilha de SFX que estiver livre naquele trecho.

## Música

Descreva o clima, de preferência em inglês, que o modelo entende melhor:
estilo, instrumentos, sensação (`upbeat corporate electronic, punchy drums,
bright synths`). A música sempre sai instrumental, de 10 a 240 segundos.

**Drop num segundo exato.** Marque a opção e diga em que segundo **do vídeo**
a música explode. O Klipe faz o que um DJ faz: a introdução toca atrás de um
filtro, na subida o filtro abre e o grave sai, há um respiro curto, e no
segundo marcado tudo volta junto. Com **Riser + impacto**, os dois efeitos
entram nas trilhas de SFX terminando e começando exatamente no drop. O painel
mostra quanto o grave sobe no drop, para você saber se ele bateu.

Numa RTX 5070: uns 12 s para carregar o modelo e 5 s para compor 30 s de
música. A música entra a volume 0,10, igual às da biblioteca, pensada para
ficar debaixo da fala. Ajuste em Propriedades.

**Variação** repete o resultado: a mesma descrição com a mesma variação gera a
mesma música.

## Narração

**Voz pronta:** nenhuma das vozes é nativa de português, então falam com
sotaque leve. Eric e Ryan foram as mais claras no teste (uma transcrição
automática acertou todas as palavras).

**Minha voz:** escolha uma gravação do projeto com você falando (por exemplo,
uma feita no **Gravar** do Klipe), o segundo em que a fala começa e escreva,
palavra por palavra, o que você diz ali. De 5 a 10 segundos de fala limpa
bastam; o Klipe usa no máximo 15. Quanto mais exato o texto, mais parecida a
voz.

> Só clone a sua voz ou a de quem deu autorização. O painel não gera sem a
> confirmação marcada.

A narração vai para uma trilha própria, **Narração**, a volume cheio. Numa
RTX 5070, 17 s de fala levaram 23 s para gerar, mais o tempo de carregar o
modelo. Textos longos mostram o progresso.

## Instalar música e narração

Cada uma mora no seu próprio ambiente, fora do editor, e ocupa a placa só
enquanto gera: o processo abre, gera e fecha, devolvendo a memória. Uma
geração por vez, porque as duas disputam a mesma placa.

Na pasta do Klipe:

```powershell
python tools/setup_musica.py --custos
python tools/setup_musica.py
```

```powershell
python tools/setup_voz.py --custos
python tools/setup_voz.py
```

`--custos` só mostra o que vai baixar. A música precisa do `git` e do
[`uv`](https://docs.astral.sh/uv/). As duas precisam de placa NVIDIA; placas
da série 50 (RTX 5070, 5080, 5090) funcionam, porque os instaladores trazem o
PyTorch para CUDA 12.8.

| | Disco | Placa (pico) | Licença |
| --- | --- | --- | --- |
| Música (ACE-Step 1.5 turbo) | 16,6 GB (7,2 de ambiente + 9,4 de modelos) | 6,5 GB | MIT |
| Narração (Qwen3-TTS 0.6B) | 9,7 GB (5,0 de ambiente + 4,7 de modelos) | 2,5 GB | Apache 2.0 |

Para desinstalar, apague `vendor/ace-step-1.5` e `models/musica` (música) ou
`.venv-voz` e `models/voz` (narração). Nada disso vai para o Git.

## Para quem mexe no código

- `som-api.js`: rotas `/api/som/*`, validação, uma geração pesada por vez,
  progresso lido das linhas `{"progresso": x}` do processo.
- `tools/sintetizar_sfx.py`: receitas de efeito, só numpy.
- `tools/gerar_musica.py`: roda no ambiente do ACE-Step. O porquê do drop por
  automação, e não por repintura, está no topo do arquivo, com as medidas.
- `tools/narrar.py`: roda em `.venv-voz`. Frases em lote de até 8.
- `public/klipe-som.js` e `.css`: o painel de Áudio → Criar.
- Testes: `node --test tests/som-api.test.cjs` e
  `python -m unittest discover -s tests -p "test_som_local.py"` (o do drop
  precisa de scipy; sem ele, esses casos são pulados).
