import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { criarApp } from '../src/app.js';
import { ProvedorHttp } from '../src/modules/pagamentos/provedor.js';
import { SimulacaoService } from '../src/modules/simulacao/simulacao-service.js';
import { RelogioSimulado } from '../src/shared/relogio.js';
import { criarSimulador } from '../src/simulador/app.js';
import { bancoDeTeste, limpar, montar, SEGREDO } from './ajuda.js';

let pool: Pool;
beforeAll(async () => {
  pool = await bancoDeTeste('assinaturas_teste_cobranca');
});
beforeEach(() => limpar(pool));
afterAll(() => pool.end());

const vezes = <T>(n: number, fn: () => T) => Array.from({ length: n }, fn);

describe('ninguém é cobrado duas vezes', () => {
  it('dez ciclos ao mesmo tempo geram uma cobrança', async () => {
    const s = montar(pool);
    await s.assinar();
    await s.responder('aprovada');
    s.relogio.avancar(31);
    await Promise.all(vezes(10, () => s.cobranca.rodarCiclo()));
    expect(s.provedor.cobrancasUnicas).toBe(2); // a primeira e a renovação
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM faturas');
    expect(rows[0].n).toBe(2);
  });

  it('se o provedor cair, reenvia depois com a mesma chave', async () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = montar(pool);
    s.provedor.foraDoAr = true;
    const id = await s.assinar();
    await s.cobranca.rodarCiclo();
    expect((await s.ver(id)).status).toBe('pendente');

    s.provedor.foraDoAr = false;
    await s.cobranca.rodarCiclo();
    await s.cobranca.rodarCiclo();
    erro.mockRestore();
    expect(s.provedor.pedidos.map((p) => p.chaveIdempotencia)).toEqual(['cobranca-1']);
    await s.responder('aprovada');
    expect((await s.ver(id)).faturas[0].tentativas).toBe(1);
  });
});

describe('webhooks', () => {
  it('o mesmo aviso dez vezes ao mesmo tempo conta uma vez', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    const evento = s.criarEvento('aprovada');
    const respostas = await Promise.all(vezes(10, () => s.enviarEvento(evento)));
    expect(respostas.every((r) => r.status === 200)).toBe(true);
    expect(respostas.filter((r) => r.body.processado)).toHaveLength(1);
    expect((await s.ver(id)).historico.filter((h: any) => h.tipo === 'pago')).toHaveLength(1);
  });

  it('um "recusada" atrasado não derruba quem já pagou', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    const atrasado = s.criarEvento('recusada');
    await s.responder('aprovada');
    expect((await s.enviarEvento(atrasado)).body.processado).toBe(false);
    expect((await s.ver(id)).status).toBe('ativa');
  });

  it('recusa aviso sem assinatura válida e não muda nada', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    const r = await s.api
      .post('/api/webhooks/pagamentos')
      .set('X-Assinatura', `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}`)
      .send(s.criarEvento('aprovada'));
    expect(r.status).toBe(401);
    expect((await s.ver(id)).status).toBe('pendente');
  });

  it('cancelar e pagar ao mesmo tempo não trava nem perde o pagamento', async () => {
    const s = montar(pool);
    for (let i = 0; i < 10; i++) {
      const id = await s.assinar({ email: `cliente${i}@exemplo.com` });
      const [cancelamento, pagamento] = await Promise.all([
        s.api.post(`/api/assinaturas/${id}/cancelar`).send({ imediato: true }),
        s.responder('aprovada'),
      ]);
      expect([cancelamento.status, pagamento.status]).toEqual([200, 200]);
      expect(await s.ver(id)).toMatchObject({ status: 'cancelada', faturas: [{ status: 'paga' }] });
    }
  });
});

it('ponta a ponta com o simulador, por HTTP', async () => {
  const relogio = new RelogioSimulado(pool);
  // Cada lado precisa do endereço do outro, então o provedor é resolvido depois.
  let provedor: ProvedorHttp;
  const { app, cobranca, assinaturas } = criarApp({
    pool,
    relogio,
    webhookSegredo: SEGREDO,
    provedor: { cobrar: (p) => provedor.cobrar(p) },
  });
  const api = app.listen(0);
  const porta = (s: typeof api) => (s.address() as AddressInfo).port;
  const simulador = criarSimulador({
    webhookUrl: `http://127.0.0.1:${porta(api)}/api/webhooks/pagamentos`,
    segredo: SEGREDO,
    atrasoMs: 1,
  });
  const servidorSimulador = simulador.app.listen(0);
  provedor = new ProvedorHttp(`http://127.0.0.1:${porta(servidorSimulador)}`);
  try {
    const simulacao = new SimulacaoService(pool, relogio, cobranca);
    const plano = await assinaturas.criarPlano({ nome: 'Pro', precoCentavos: 7990, intervalo: 'mensal', diasTeste: 7 });
    const assinar = (nome: string, cartao: string) =>
      assinaturas.assinar({ cliente: { nome, email: `${nome}@exemplo.com` }, planoId: plano.id, cartao });
    await assinar('boa', 'cartao_ok');
    await assinar('instavel', 'cartao_instavel');
    await assinar('sem-saldo', 'cartao_sem_saldo');
    await simulacao.avancar(20);
    const { rows } = await pool.query(
      'SELECT c.nome, a.status FROM assinaturas a JOIN clientes c ON c.id = a.cliente_id ORDER BY a.id',
    );
    expect(rows).toEqual([
      { nome: 'boa', status: 'ativa' },
      { nome: 'instavel', status: 'ativa' },
      { nome: 'sem-saldo', status: 'cancelada' },
    ]);
    expect(simulador.cobrancas.size).toBe(1 + 3 + 4);
  } finally {
    servidorSimulador.close();
    api.close();
  }
});
