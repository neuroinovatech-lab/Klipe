# Estúdio azul e âmbar

Para uma pessoa central em estúdio fixo, parede azul e luminária quente, use a fonte original SDR Rec.709. Confirme o perfil da câmera com o material disponível. Evite Log, HDR, filmagem já tratada, contraluz extrema, cortes entre cenários ou câmera móvel. O detector verifica cores e posição, sem reconhecer a identidade da pessoa ou garantir a curva de gravação.

No Windows com NVIDIA, o tratamento local usa OpenCL e NVENC. No Mac usa Metal e VideoToolbox. O ambiente Python precisa ter NumPy e PyAV. Na importação, acompanhe cada câmera em Mídia → Biblioteca → Base de imagem. Use Conferir a 100% e alterne entre as versões antes de salvar. Se a fonte tiver perfil incerto, revise o material original.

A análise da Assistente sugere este perfil quando a abertura combina. Em projetos anteriores, selecione um clipe da V1 e abra Ajuste → Básico → Estúdio azul e âmbar. Use Analisar e aplicar. O tratamento se estende à fonte da V1 inteira, inclusive trechos cortados da mesma fonte. A troca é reversível e mantém o original. Evite aplicar LUTs, redução de ruído, nitidez ou o mesmo perfil duas vezes. Respeite o salvamento manual.

O motor em tools/estudio usa a média dos 12 primeiros quadros, diferença por pixel e mapa de calor da luz. Suaviza o fundo, protege a textura da pessoa e realça detalhes após a limpeza. A luz azul e a luz quente recebem tratamentos separados. O ajuste nas mãos reduz o contraste adicionado diante do abajur. As áreas são relativas ao enquadramento. Confira a 100% o rosto, a franja, os dedos contra a luz, o notebook e as flores. Observe o degradê e o desfoque em reprodução normal. Se houver halos, mudança de cenário ou recorte incorreto, volte ao original. Nunca reconstrua pele ou fios.

A mídia tratada permanece no mesmo projeto. A prévia e a renderização usam essa fonte. O render final da timeline segue as configurações do exportador. Para preservar a codificação do tratamento sem títulos, cortes ou outras alterações, use o arquivo tratado diretamente. Não substitua o original no disco.
