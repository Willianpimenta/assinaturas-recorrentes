import { randomUUID } from 'node:crypto';
import { setTimeout as esperar } from 'node:timers/promises';
import express from 'express';
import { z } from 'zod';
import { assinarWebhook } from '../modules/pagamentos/assinatura-webhook.js';

const pedidoSchema = z.object({
  referencia: z.string(),
  valorCentavos: z.number().int().positive(),
  cartao: z.string(),
  tentativa: z.number().int().positive(),
});
type Pedido = z.infer<typeof pedidoSchema>;

interface Opcoes {
  webhookUrl: string;
  segredo: string;
  atrasoMs?: number;
}

/** Cartões de teste. O nome diz o que acontece. */
function decidir({ cartao, tentativa }: Pedido): { tipo: string; motivo: string | null } {
  const recusa = (motivo: string) => ({ tipo: 'cobranca.recusada', motivo });
  if (cartao === 'cartao_sem_saldo') return recusa('saldo insuficiente');
  if (cartao === 'cartao_vencido') return recusa('cartão vencido');
  if (cartao === 'cartao_instavel' && tentativa < 3) return recusa('banco não respondeu');
  return { tipo: 'cobranca.aprovada', motivo: null };
}

/**
 * Provedor de pagamento de mentira, em processo separado. Imita o que dá
 * trabalho nos de verdade: responde antes de decidir, avisa por webhook
 * assinado e manda o mesmo aviso mais de uma vez.
 */
export function criarSimulador({ webhookUrl, segredo, atrasoMs = 30 }: Opcoes) {
  const porChave = new Map<string, { id: string; pedido: Pedido }>();

  async function avisar(id: string, pedido: Pedido): Promise<void> {
    const { tipo, motivo } = decidir(pedido);
    const corpo = JSON.stringify({
      id: `evt_${randomUUID()}`,
      tipo,
      cobranca: { id, referencia: pedido.referencia, motivo },
    });
    await esperar(atrasoMs);
    let entregues = 0;
    for (let tentativa = 1; tentativa <= 6 && entregues < 2; tentativa++) {
      const ok = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Assinatura': assinarWebhook(corpo, segredo) },
        body: corpo,
      }).then(
        (r) => r.ok,
        () => false,
      );
      if (ok) entregues++;
      else await esperar(atrasoMs * 2 ** tentativa);
    }
    if (entregues === 0) console.error(`[simulador] webhook de ${id} não foi entregue`);
  }

  const app = express();
  app.use(express.json());
  app.get('/saude', (_req, res) => {
    res.json({ ok: true });
  });
  app.post('/cobrancas', (req, res) => {
    const chave = req.get('Idempotency-Key');
    const pedido = pedidoSchema.safeParse(req.body);
    if (!chave || !pedido.success) {
      res.status(400).json({ erro: 'pedido inválido' });
      return;
    }
    const existente = porChave.get(chave);
    if (existente) {
      res.json({ id: existente.id, status: 'processando' });
      return;
    }
    const id = `cob_${randomUUID()}`;
    porChave.set(chave, { id, pedido: pedido.data });
    res.status(202).json({ id, status: 'processando' });
    void avisar(id, pedido.data);
  });

  return { app, cobrancas: porChave };
}
