import { describe, expect, it } from 'vitest';
import { fimDoPeriodo } from '../src/modules/assinaturas/periodo.js';
import { assinarWebhook, webhookConfiavel } from '../src/modules/pagamentos/assinatura-webhook.js';

const dia = (d: Date) => d.toISOString().slice(0, 10);

describe('fim do período', () => {
  it('quem assina dia 31 volta ao dia 31 depois de fevereiro', () => {
    const datas: string[] = [];
    let inicio = new Date('2027-01-31T10:00:00Z');
    for (let i = 0; i < 4; i++) {
      inicio = fimDoPeriodo(inicio, 'mensal', 31);
      datas.push(dia(inicio));
    }
    expect(datas).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  });

  it('vira o ano e respeita ano bissexto', () => {
    expect(dia(fimDoPeriodo(new Date('2027-12-15T00:00:00Z'), 'mensal', 15))).toBe('2028-01-15');
    expect(dia(fimDoPeriodo(new Date('2028-02-29T00:00:00Z'), 'anual', 29))).toBe('2029-02-28');
  });

  it('mantém o horário', () => {
    expect(fimDoPeriodo(new Date('2027-03-10T18:45:00Z'), 'mensal', 10).toISOString()).toBe('2027-04-10T18:45:00.000Z');
  });
});

describe('assinatura do webhook', () => {
  const corpo = '{"id":"evt_1"}';
  const agora = 1_800_000_000;
  const cabecalho = assinarWebhook(corpo, 'segredo', agora);

  it('aceita o que o provedor assinou', () => {
    expect(webhookConfiavel(corpo, cabecalho, 'segredo', agora + 10)).toBe(true);
  });

  it.each([
    ['corpo alterado', '{"id":"evt_2"}', cabecalho, 'segredo', agora],
    ['outro segredo', corpo, cabecalho, 'outro', agora],
    ['aviso antigo', corpo, cabecalho, 'segredo', agora + 301],
    ['instante trocado', corpo, cabecalho.replace(`t=${agora}`, `t=${agora + 1}`), 'segredo', agora],
    ['sem cabeçalho', corpo, undefined, 'segredo', agora],
    ['cabeçalho sem sentido', corpo, 'v1=abc', 'segredo', agora],
  ])('recusa: %s', (_nome, c, h, s, t) => {
    expect(webhookConfiavel(c, h, s, t)).toBe(false);
  });
});
