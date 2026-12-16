"""Agrupa entradas de MotionCore sem recodificar nem descartar sobreposições."""
from pathlib import Path


def distribuir(itens):
    # Uma camada nova precisa ficar acima de todas as camadas simultâneas.
    # O agrupamento mantém a ordem do compositor para cada par que se cruza.
    linhas = []
    for item in itens:
        inicio = item[1]
        nivel = max((i+1 for i,linha in enumerate(linhas)
                     if linha[-1][2] > inicio), default=0)
        if nivel == len(linhas):
            linhas.append([])
        linhas[nivel].append(item)
    return linhas


def listas(itens, pasta):
    saida=[]
    for indice, linha in enumerate(distribuir(itens)):
        if len(linha) == 1:
            saida.append(linha[0])
            continue
        arq = Path(pasta) / f"camada{indice}.ffconcat"
        texto = ["ffconcat version 1.0"]
        inicio = linha[0][1]
        intervalos=[]
        for i, item in enumerate(linha):
            mov, a, b = item[:3]
            # Usar tempos cumulativos arredondados evita deriva em 23,976 fps.
            path = Path(mov).resolve().as_posix().replace("'", "'\\''")
            texto.append("file '" + path + "'")
            if i+1 < len(linha):
                delta = round((linha[i+1][1]-inicio)*1e6)-round((a-inicio)*1e6)
                texto.extend([f"duration {delta}us",f"outpoint {delta}us"])
            intervalos.append((a,b))
        arq.write_text("\n".join(texto)+"\n",encoding="utf8")
        saida.append((arq,inicio,linha[-1][2],{},False,intervalos))
    return saida
