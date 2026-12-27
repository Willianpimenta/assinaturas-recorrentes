import express, { Router } from 'express';
import { ErroHttp } from '../../shared/erros.js';
import { type CobrancaService, eventoSchema } from '../cobranca/cobranca-service.js';
import { webhookConfiavel } from './assinatura-webhook.js';

/** Precisa vir antes do express.json: a assinatura é calculada sobre o corpo exato que chegou. */
export function rotaWebhook(cobranca: CobrancaService, segredo: string): Router {
  const rotas = Router();
  rotas.post('/webhooks/pagamentos', express.text({ type: '*/*', limit: '32kb' }), async (req, res) => {
    const corpo = typeof req.body === 'string' ? req.body : '';
    if (!webhookConfiavel(corpo, req.get('X-Assinatura'), segredo)) {
      throw new ErroHttp(401, 'assinatura_invalida', 'Assinatura do webhook inválida ou vencida.');
    }
    const processado = await cobranca.receberEvento(eventoSchema.parse(JSON.parse(corpo)));
    // Repetido também responde 200, senão o provedor continua tentando.
    res.json({ processado });
  });
  return rotas;
}
