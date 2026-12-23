# Line Watch

[![CI](https://github.com/herzog-joaovitor/line-watch/actions/workflows/ci.yml/badge.svg)](https://github.com/herzog-joaovitor/line-watch/actions/workflows/ci.yml)

**[Testar a demonstração](https://linewatch.joaovitor-herzog.com)** · [Read in English](README.md)

Quando uma máquina de uma linha de produção falha, a linha inteira para e perde dinheiro até alguém
descobrir qual consertar. **O Line Watch aponta essa máquina em segundos, então ninguém precisa procurar.**

É uma sala de controle ao vivo de uma pequena linha de envase simulada, feita para você quebrar.
Superaqueça uma máquina, trave outra ou corte o sinal. O alarme toca, você conserta, e um relatório mostra
quanto custou.

![A pasteurizadora superaquecendo: a máquina e as leituras dela ficam vermelhas e o resto da tela continua cinza](docs/images/alarm-pt.jpg)

A fábrica, as máquinas e as leituras são simuladas. Cada visitante tem a sua.

## Quanto economiza

![A busca que o Line Watch evita: três máquinas para verificar, com a perda crescendo a cada uma](docs/images/savings-pt.jpg)

Esta linha faz 40 garrafas por minuto, de R$ 2,40 cada, então cada minuto parado custa **R$ 96**. Sem
monitoramento, alguém vê que pararam de sair garrafas e volta do fim da linha verificando cada máquina. Se
a pasteurizadora falhou, são três máquinas:

> 3 máquinas × 2 minutos × R$ 96 = **R$ 576 economizados em uma parada**, ou cerca de R$ 27.600 por ano com
> quatro paradas por mês

Os dois minutos e as quatro paradas são suposições, não medições, e o app deixa mudar os dois. O conserto
demora o mesmo de qualquer forma, então não conta como economia.

## O que experimentar

1. **Superaqueça a pasteurizadora.** Seja rápido e o conserto termina antes de perder produção. O alarme aparece depois de três leituras acima do limite. As
   máquinas anteriores enchem de garrafas e as seguintes ficam sem, mas só a que falhou gera alarme.
2. **Corte o sinal da tampadora.** A tela mostra o que deixou de saber. Reconecte, e as leituras que ela
   guardou preenchem o buraco no gráfico.
3. **Abra também no celular.** As duas telas mostram a mesma fábrica. Mude uma para gestor para enviar um
   técnico, alterar limites e aprovar relatórios, o que um operador não pode fazer.
4. **Recarregue a página.** A fábrica continua de onde estava.

## Como funciona

```mermaid
flowchart LR
    subgraph Servidor
        S[Máquinas simuladas] --> G[Gateways<br>guardam leituras sem conexão]
        G --> M[Monitoramento<br>regras fixas de alarme]
        M --> H[Fábricas ao vivo]
    end
    H <-->|WebSocket| B[Navegadores]
    H -->|lotes| P[(PostgreSQL)]
```

- **O monitoramento só sabe o que as máquinas enviam.** O simulador e o monitoramento são separados, então
  sem sinal ele fica mesmo às cegas até as leituras chegarem.
- **Leituras atrasadas valem pela hora em que foram medidas.** Um problema que aconteceu sem sinal recebe
  a hora real em que começou. Leituras repetidas são reconhecidas pelo número e descartadas.
- **Uma falha, um alarme.** Máquinas à espera de uma vizinha quebrada aparecem esperando, não quebradas.
- **As pessoas vêm antes do banco de dados.** As mudanças chegam primeiro às telas e são salvas em
  seguida. Se o banco cair, a fábrica continua e salva tudo quando ele voltar.
- **O servidor decide quem pode fazer o quê.** Cada papel tem uma chave, e toda ação fica registrada.
- **Cor significa problema.** Como em salas de controle reais, a tela fica cinza enquanto tudo vai bem.
  Alarmes são vermelhos com um triângulo, e sinais perdidos são azuis com um círculo partido, então a cor
  nunca é a única pista.
- **O relatório é escrito por código, não por IA**, então só afirma o que foi gravado. A
  economia é uma estimativa, e aparece como tal.

A [arquitetura](docs/architecture.md) (em inglês) explica cada ponto com mais detalhes.

## Resultados medidos

200 fábricas abertas ao mesmo tempo com duas telas cada, todas quebrando e consertando máquinas, por 30
segundos. Servidor, banco e teste rodaram juntos em um computador de desenvolvimento, então estes números
não incluem o atraso da internet:

| Medida                                   | Resultado                     |
| ---------------------------------------- | ----------------------------- |
| Da ação de uma pessoa à conexão da outra | mediana de 4 ms, p99 de 17 ms |
| Conexões ao vivo                         | 400, nenhuma caiu             |
| Leituras gravadas                        | 211.450, nenhuma faltando     |
| Uso do servidor                          | 7% de um núcleo, 228 MB       |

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
npm test                                            # regras, servidor e banco de dados
npx playwright install chromium                     # uma vez
npm run build && npm run e2e                        # o app inteiro em um navegador
```

- As regras de alarme usam um relógio falso, então horas de fábrica levam milissegundos.
- Os testes do servidor usam PostgreSQL e WebSockets de verdade. Um deles corta as conexões com o banco no
  meio das gravações e confere que nenhuma leitura se perde.
- Os testes no navegador cobrem o conserto completo, duas pessoas na mesma fábrica, quedas de conexão, um
  celular em português e acessibilidade.

## Feito com

TypeScript, Node.js, Fastify, PostgreSQL, React, Three.js, Vitest, Playwright e Docker.
[Como é publicado](deploy/README.md) (em inglês).

## Licença

[MIT](LICENSE)
