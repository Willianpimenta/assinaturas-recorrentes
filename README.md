# Assinaturas recorrentes

![CI](https://github.com/Willianpimenta/assinaturas-recorrentes/actions/workflows/ci.yml/badge.svg)

Cobrar um cartão uma vez é simples. Cobrar todo mês, por anos, com cartão que vence, banco que não responde, cliente que cancela no meio e servidor que reinicia na hora errada, sem **nunca cobrar duas vezes**, é outro problema. Este projeto resolve esse segundo problema.

![Painel com as assinaturas, a linha do tempo de uma delas e o controle para avançar o tempo](docs/imagens/painel.png)

O botão **Avançar** move o relógio do sistema. Dá para ver em segundos um teste grátis virar cobrança, um pagamento ser recusado, as novas tentativas e a renovação do mês seguinte.

## O que acontece quando...

| Situação | Resposta do sistema |
|---|---|
| Duas instâncias rodam a cobrança ao mesmo tempo | Cada período tem uma única fatura, garantida por `UNIQUE` no banco, e só uma instância consegue pegar a tentativa |
| O servidor cai entre registrar e cobrar | A tentativa já está gravada. O próximo ciclo reenvia com a mesma chave de idempotência |
| O provedor manda o mesmo aviso cinco vezes | O id do evento é salvo na mesma transação. Os repetidos respondem 200 e não fazem nada |
| Um "recusado" atrasado chega depois do "aprovado" | Só a primeira resposta de cada cobrança conta |
| Alguém forja um aviso de pagamento | HMAC-SHA256 sobre o corpo exato, comparação em tempo constante e validade de 5 minutos |
| O cartão é recusado | Tenta de novo em 1, 3 e 5 dias. O acesso continua nesse período. Depois disso, cancela |
| O cliente assinou no dia 31 | Paga em 28 de fevereiro e volta para 31 de março |
| O cliente cancela | Usa até o fim do que pagou e pode mudar de ideia antes disso |
| O pagamento entra depois do cancelamento | A assinatura continua cancelada, e o histórico avisa que é preciso estornar |

## Ciclo de vida

```mermaid
stateDiagram-v2
    [*] --> Teste: plano com teste grátis
    [*] --> Pendente: plano sem teste
    Pendente --> Ativa: pagamento aprovado
    Teste --> Ativa: pagamento aprovado
    Teste --> Inadimplente: recusado
    Ativa --> Ativa: renovação paga
    Ativa --> Inadimplente: recusado
    Inadimplente --> Ativa: nova tentativa aprovada
    Inadimplente --> Cancelada: 4 recusas
    Pendente --> Cancelada: 4 recusas
    Ativa --> Cancelada: fim do período após pedido
    Cancelada --> [*]
```

## Como a cobrança funciona

```mermaid
sequenceDiagram
    participant C as Ciclo de cobrança
    participant DB as PostgreSQL
    participant P as Provedor
    participant W as Webhook
    C->>DB: grava a tentativa (transação)
    C->>P: cobrar, com Idempotency-Key
    P-->>C: 202, processando
    P->>W: aviso assinado: aprovada ou recusada
    W->>DB: evento + cobrança + fatura + assinatura (uma transação)
    P->>W: mesmo aviso de novo
    W-->>P: 200, já processado
```

O provedor deste repositório é um **simulador em processo separado**. Ele imita o que dá trabalho nos de verdade: responde antes de decidir, avisa por webhook e repete os avisos. Os cartões de teste dizem no nome o que vai acontecer.

O sistema conhece só a interface [`ProvedorPagamento`](src/modules/pagamentos/provedor.ts), que tem um método. Integrar Stripe, Mercado Pago ou Asaas significa escrever outra classe e traduzir os eventos deles.

## Rodando

```bash
git clone https://github.com/Willianpimenta/assinaturas-recorrentes
cd assinaturas-recorrentes
docker compose up --build
# em outro terminal, para começar com dados de exemplo:
docker compose exec api node dist/scripts/seed.js
```

Painel em <http://localhost:3335> e documentação da API em <http://localhost:3335/docs>.

<details>
<summary>Desenvolvimento sem Docker na API</summary>

```bash
docker compose up -d db
npm install
cp .env.example .env
npm run dev:simulador   # provedor de mentira na porta 3336
npm run dev             # API na porta 3335
npm run seed            # com os dois no ar
npm run dev:web         # painel com recarga automática
npm test                # precisa do banco no ar
```

</details>

## Testes

O tempo entra no sistema como dependência ([`relogio.ts`](src/shared/relogio.ts)), então um teste passa um ano inteiro, dia por dia, e confere que houve exatamente 13 faturas.

- **Ciclo de vida:** teste grátis, renovação mensal e anual, novas tentativas, troca de cartão, cancelamento e desistência.
- **Cobrança segura:** dez ciclos simultâneos geram uma cobrança, dez avisos iguais contam uma vez, e cancelar junto com o pagamento não trava nem perde dinheiro.
- **Ponta a ponta:** API e simulador conversando por HTTP, com webhooks de verdade.

Os testes também foram conferidos no sentido contrário: removendo as travas do código, eles falham.

## Telas

| Depois de quatro recusas | Nova assinatura |
|---|---|
| ![Assinatura cancelada por falta de pagamento](docs/imagens/recusas.png) | ![Formulário com planos e cartões de teste](docs/imagens/nova.png) |

## API

| Método | Rota | O que faz |
|---|---|---|
| `GET` `POST` | `/api/planos` | Lista e cria planos |
| `GET` `POST` | `/api/assinaturas` | Lista (por `status`) e assina |
| `GET` | `/api/assinaturas/:id` | Detalhe com faturas e histórico |
| `POST` | `/api/assinaturas/:id/cancelar` | No fim do período, ou agora com `imediato` |
| `POST` | `/api/assinaturas/:id/manter` | Desfaz o cancelamento marcado |
| `PUT` | `/api/assinaturas/:id/cartao` | Troca o cartão e cobra o que está pendente |
| `GET` | `/api/metricas` | Receita mensal, total recebido e situação |
| `POST` | `/api/webhooks/pagamentos` | Avisos do provedor |

![Documentação da API no Swagger](docs/imagens/api.png)

## Decisões

- **O banco é a última palavra.** As regras "uma fatura por período" e "uma cobrança em andamento por fatura" são índices únicos. O código pode errar, o banco não deixa passar.
- **Gravar antes de cobrar.** Na ordem inversa, uma queda no meio deixaria uma cobrança que ninguém sabe que existe.
- **O acesso só muda com o webhook.** A resposta imediata do provedor diz que ele recebeu o pedido, não que o dinheiro entrou.
- **Número de cartão nunca passa por aqui.** A API recusa qualquer coisa que não seja o identificador gerado pelo provedor.
- **Dinheiro em centavos, com número inteiro.**
- **O avanço do tempo é opcional.** Sem `SIMULACAO=true`, a rota nem é registrada.

## O que ficou de fora

Login, estorno automático, nota fiscal e troca de plano com valor proporcional.

## Tecnologias

TypeScript, Node.js 22, Express 5, PostgreSQL 16, Zod 4, React 19, Vite, Vitest, Docker e GitHub Actions.

---

Terceiro de três projetos inspirados no vídeo [3 Projetos Que Eu Gostaria de Ver no GitHub de um Júnior](https://www.youtube.com/watch?v=WrtiYlSzXuI), do Loid Padre. Feito por [Willian Pimenta](https://www.linkedin.com/in/willian-rodrigues-dev). Licença MIT.
