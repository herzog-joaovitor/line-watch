# Line Watch

[![CI](https://github.com/herzog-joaovitor/line-watch/actions/workflows/ci.yml/badge.svg)](https://github.com/herzog-joaovitor/line-watch/actions/workflows/ci.yml)

**Quando uma máquina falha, o Line Watch mantém a produção.** Ele passa o trabalho para as linhas boas,
acelera cada uma dentro de limites seguros, recupera o atraso depois do conserto e mostra quanto dinheiro
isso economizou.

**[Testar a demonstração](https://linewatch.joaovitor-herzog.com)** · [Read in English](README.md)

![A linha 1 superaquece. Ela foi desacelerada e as linhas 2 e 3 aceleraram, então o plano é cumprido](docs/images/alarm-pt.jpg)

A fábrica é simulada, e cada visitante tem a sua para quebrar.

## O problema

Uma linha de produção parada perde dinheiro a cada minuto até voltar. A maioria dos monitoramentos só envia
um alarme, então a perda continua até alguém chegar e consertar a máquina. O Line Watch age nesse meio-tempo.

Esta é uma máquina superaquecida, da demonstração guiada:

|                                   | Sem o Line Watch                        | Com o Line Watch                                    |
| --------------------------------- | --------------------------------------- | --------------------------------------------------- |
| A máquina                         | esquenta até se desligar                | é desacelerada a tempo e continua                   |
| As outras duas linhas             | seguem como sempre                      | aceleram de 40 para 48 garrafas por minuto          |
| Garrafas dentro da pasteurizadora | 30 se estragam                          | a linha é esvaziada antes, então nenhuma se estraga |
| Depois do conserto                | as garrafas que faltam nunca são feitas | as três linhas aceleram até não faltar nada         |
| **Quanto a falha custa**          | **cerca de R$ 3.075**                   | **cerca de R$ 69**                                  |

## De onde vêm os números

A economia é calculada, não chutada. Ao lado da sua fábrica, o servidor roda uma **gêmea** que sofre as mesmas
falhas e os mesmos consertos nos mesmos momentos, mas em que cada linha mantém a velocidade normal. A economia
é a diferença entre as duas.

Ainda é uma simulação, então depende de como é a fábrica simulada:

| Suposição               | Valor                                                                 |
| ----------------------- | --------------------------------------------------------------------- |
| Velocidade              | 40 garrafas por minuto em cada linha, com máquinas feitas para até 48 |
| Uma garrafa não feita   | perde R$ 2,40                                                         |
| Uma garrafa jogada fora | perde R$ 0,90 de material                                             |
| Acima de 40             | 1% a mais de garrafas rejeitadas                                      |
| Um conserto             | leva 20 minutos, igual nas duas fábricas                              |
| A gêmea                 | ninguém passa trabalho à mão nem faz hora extra para recuperar        |

A velocidade extra é pequena de propósito. As linhas costumam andar na velocidade que rende mais garrafas
boas, que pode ficar [um pouco abaixo da nominal](https://www.fabrico.io/blog/line-speed-trial/). O Line Watch
só usa essa folga, e só enquanto algo está errado. Se todas as linhas já andassem no limite, não haveria ganho
em passar o trabalho, só em esvaziar uma linha antes de pará-la.

## Como usar

1. **Aperte "Mostrar uma falha".** Uma máquina superaquece, e a demonstração responde e conserta sozinha.
   Leva cerca de um minuto. Um segundo é um minuto na fábrica.
2. **Quebre você mesmo.** Cada problema recebe uma resposta diferente:

   | Você faz isto           | O Line Watch faz isto                                                                   |
   | ----------------------- | --------------------------------------------------------------------------------------- |
   | Superaquece uma máquina | Desacelera a linha antes que ela se desligue e passa o resto do trabalho para as outras |
   | Gasta um rolamento      | Percebe que a linha só anda devagar e envia só o que ela aguenta                        |
   | Trava uma máquina       | Manda as garrafas para as outras linhas antes mesmo de confirmar o alarme               |
   | Corta um sinal          | Mantém a linha, mas não acelera uma máquina que não enxerga                             |
   | Planeja uma manutenção  | Faz uma reserva antes, então a parada não perde produção                                |

3. **Compare as escolhas.** "Formas de lidar com a linha 1" dá o preço de cada opção e marca a que o Line
   Watch segue.
4. **Seja o dono.** Mude para gestor para desligar o piloto automático, baixar a velocidade máxima ou proibir
   a recuperação. Depois quebre algo de novo e compare.
5. **Leia o relatório** de cada falha: toda decisão, o motivo e quanto custou.
6. **Abra também no celular.** As duas telas mostram a mesma fábrica.

## Como funciona

```mermaid
flowchart LR
    subgraph Servidor
        S[Três linhas simuladas] --> G[Gateways<br>guardam leituras sem conexão]
        G --> M[Monitoramento<br>encontra problemas]
        M --> C[Controlador<br>divide o trabalho]
        C -->|velocidade de cada linha| S
        T[Fábrica gêmea<br>mesmas falhas, sem controle] -.->|compara o custo| H
        M --> H[Fábricas ao vivo]
        C --> H
    end
    H <-->|WebSocket| B[Navegadores]
    H -->|lotes| P[(PostgreSQL)]
```

- **Ele decide com regras, não com IA.** A mesma situação recebe sempre a mesma decisão, com um motivo que
  qualquer pessoa entende. O dono precisa confiar nele para mexer na velocidade de uma linha.
- **Ele respeita limites.** Nunca passa da velocidade nominal, nunca acelera uma máquina que não enxerga ou
  que está perto de um limite, e nunca religa uma máquina em conserto. Um teste quebra máquinas ao acaso por
  2.000 minutos de fábrica para conferir a velocidade.
- **Ele só sabe o que as máquinas enviam.** O simulador é separado, então sem sinal ele fica mesmo às cegas.
  Ainda assim percebe uma máquina muda que parou, porque as vizinhas começam a esperar.
- **Leituras atrasadas valem pela hora em que foram medidas.** As repetidas são reconhecidas e descartadas.
- **Uma falha, um alarme.** Máquinas à espera de uma vizinha quebrada aparecem esperando, não quebradas.
- **As pessoas vêm antes do banco de dados.** As mudanças chegam primeiro às telas e são salvas em seguida.
  Se o banco cair, a fábrica continua e salva tudo quando ele voltar.
- **O servidor decide quem pode fazer o quê.** Cada papel tem uma chave, e toda ação fica registrada.
- **Cor significa problema.** Como em salas de controle reais, a tela fica cinza enquanto tudo vai bem.
- **O relatório é escrito por código, não por IA**, então só afirma o que foi gravado.

A [arquitetura](docs/architecture.md) (em inglês) explica cada ponto com mais detalhes.

## Resultados medidos

200 fábricas abertas ao mesmo tempo com duas telas cada, todas quebrando e consertando máquinas, por 40
segundos. Servidor, banco e teste rodaram juntos em um computador de desenvolvimento, então estes números
não incluem o atraso da internet:

| Medida                                   | Resultado                     |
| ---------------------------------------- | ----------------------------- |
| Da ação de uma pessoa à conexão da outra | mediana de 4 ms, p99 de 22 ms |
| Conexões ao vivo                         | 400, nenhuma caiu             |
| Leituras gravadas                        | 483.255, nenhuma faltando     |
| Uso do servidor                          | 15% de um núcleo, 304 MB      |

Para repetir: `npm run build && npm run load`.

## Como rodar

Com Docker, em http://localhost:8080:

```bash
docker compose up --build
```

Para desenvolver, basta o Node.js 24 ou mais recente. Um PostgreSQL temporário inicia sozinho:

```bash
npm install
npm run dev     # http://localhost:5173
```

## Testes

```bash
npm test                                            # regras, servidor, banco de dados e publicação
npx playwright install chromium                     # uma vez
npm run build && npm run e2e                        # o app inteiro em um navegador
```

- Nos testes a fábrica usa um relógio falso, então horas de produção levam milissegundos.
- Um teste compara os preços mostrados ao dono com o que depois acontece na fábrica.
- Os testes do servidor usam PostgreSQL e WebSockets de verdade. Um deles corta as conexões com o banco no
  meio das gravações e confere que nenhuma leitura se perde.
- O script que atualiza o site roda com repositórios git de verdade, com Docker e GitHub simulados: ele precisa
  esperar os testes e manter a versão antiga no ar quando a nova não compila.
- Os testes no navegador cobrem a demonstração guiada, um conserto completo, a manutenção planejada, as regras
  do dono, duas pessoas na mesma fábrica, quedas de conexão, um servidor lotado, um celular em português
  e acessibilidade.

## Feito com

TypeScript, Node.js, Fastify, PostgreSQL, React, Three.js, Vitest, Playwright e Docker.
[Como é publicado](deploy/README.md) (em inglês).

## Licença

[MIT](LICENSE)
