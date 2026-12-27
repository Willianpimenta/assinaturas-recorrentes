import { createHmac, timingSafeEqual } from 'node:crypto';

const TOLERANCIA_S = 300;

const calcular = (corpo: string, segredo: string, instante: number): string =>
  createHmac('sha256', segredo).update(`${instante}.${corpo}`).digest('hex');

/** Gera o cabeçalho `t=...,v1=...`, no mesmo estilo usado pelo Stripe. */
export function assinarWebhook(corpo: string, segredo: string, instante = Math.floor(Date.now() / 1000)): string {
  return `t=${instante},v1=${calcular(corpo, segredo, instante)}`;
}

/** Confere autoria, conteúdo e idade. Webhook antigo é recusado para impedir reenvio malicioso. */
export function webhookConfiavel(
  corpo: string,
  cabecalho: string | undefined,
  segredo: string,
  agora = Math.floor(Date.now() / 1000),
): boolean {
  const partes = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(cabecalho ?? '');
  if (!partes) return false;
  const instante = Number(partes[1]);
  if (Math.abs(agora - instante) > TOLERANCIA_S) return false;
  return timingSafeEqual(Buffer.from(partes[2]!, 'hex'), Buffer.from(calcular(corpo, segredo, instante), 'hex'));
}
