import { z } from 'zod';

export interface PedidoCobranca {
  /** Repetir a chamada com a mesma chave nunca gera uma segunda cobrança. */
  chaveIdempotencia: string;
  /** Identificador nosso, que volta no webhook. */
  referencia: string;
  valorCentavos: number;
  cartao: string;
  tentativa: number;
}

/**
 * O que o sistema precisa de um provedor de pagamento. A resposta diz apenas
 * que o pedido foi aceito: aprovado ou recusado chega depois, por webhook.
 */
export interface ProvedorPagamento {
  cobrar(pedido: PedidoCobranca): Promise<{ idExterno: string }>;
}

const respostaSchema = z.object({ id: z.string().min(1) });

export class ProvedorHttp implements ProvedorPagamento {
  constructor(private readonly url: string) {}

  async cobrar({ chaveIdempotencia, ...corpo }: PedidoCobranca): Promise<{ idExterno: string }> {
    const resposta = await fetch(new URL('/cobrancas', this.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': chaveIdempotencia },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(10_000),
    });
    if (!resposta.ok) throw new Error(`provedor respondeu HTTP ${resposta.status}`);
    return { idExterno: respostaSchema.parse(await resposta.json()).id };
  }
}
