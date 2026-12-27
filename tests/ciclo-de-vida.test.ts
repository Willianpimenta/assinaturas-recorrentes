import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bancoDeTeste, limpar, montar } from './ajuda.js';

let pool: Pool;
beforeAll(async () => {
  pool = await bancoDeTeste('assinaturas_teste_ciclo');
});
beforeEach(() => limpar(pool));
afterAll(() => pool.end());

describe('assinar', () => {
  it('só libera o acesso quando o pagamento é confirmado', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    expect(await s.ver(id)).toMatchObject({ status: 'pendente', temAcesso: false });
    await s.responder('aprovada');
    expect(await s.ver(id)).toMatchObject({
      status: 'ativa',
      temAcesso: true,
      periodoFim: '2027-02-10T12:00:00.000Z',
      faturas: [{ status: 'paga', valorCentavos: 5000 }],
    });
  });

  it('no teste grátis, cobra só quando ele termina', async () => {
    const s = montar(pool);
    const id = await s.assinar({ diasTeste: 7 });
    await s.passarDias(6);
    expect(s.provedor.pedidos).toHaveLength(0);
    expect(await s.ver(id)).toMatchObject({ status: 'teste', temAcesso: true });
    await s.passarDias(1);
    await s.responder('aprovada');
    expect(await s.ver(id)).toMatchObject({ status: 'ativa', periodoFim: '2027-02-17T12:00:00.000Z' });
  });

  it('não deixa assinar o mesmo plano duas vezes, mas deixa voltar depois de cancelar', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    await expect(s.assinar()).rejects.toThrow('ja_assina');
    await s.api.post(`/api/assinaturas/${id}/cancelar`);
    expect(await s.assinar()).toBeGreaterThan(id);
  });

  it('recusa número de cartão, e-mail inválido e plano inexistente', async () => {
    const { api } = montar(pool);
    const base = { cliente: { nome: 'Ana', email: 'ana@exemplo.com' }, planoId: 1, cartao: 'cartao_ok' };
    const enviar = async (dados: object) => (await api.post('/api/assinaturas').send(dados)).status;
    expect(await enviar({ ...base, cartao: '4111111111111111' })).toBe(400);
    expect(await enviar({ ...base, cliente: { nome: 'Ana', email: 'ana' } })).toBe(400);
    expect(await enviar(base)).toBe(404);
  });
});

describe('renovar', () => {
  it('cobra uma vez por mês durante um ano', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    await s.responder('aprovada');
    for (let dia = 1; dia <= 365; dia++) {
      const antes = s.provedor.pedidos.length;
      await s.passarDias(1);
      if (s.provedor.pedidos.length > antes) await s.responder('aprovada');
    }
    const { faturas, status } = await s.ver(id);
    expect(status).toBe('ativa');
    expect(faturas).toHaveLength(13); // a primeira e mais 12 renovações
    expect(new Set(faturas.map((f: any) => f.periodoInicio.slice(8, 10)))).toEqual(new Set(['10']));
  });

  it('plano anual não cobra antes de um ano', async () => {
    const s = montar(pool);
    await s.assinar({ intervalo: 'anual' });
    await s.responder('aprovada');
    await s.passarDias(364);
    expect(s.provedor.pedidos).toHaveLength(1);
    await s.passarDias(1);
    expect(s.provedor.pedidos).toHaveLength(2);
  });
});

describe('pagamento recusado', () => {
  it('tenta de novo em 1, 3 e 5 dias e depois cancela', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    await s.responder('aprovada');
    await s.passarDias(31);
    await s.responder('recusada');
    expect(await s.ver(id)).toMatchObject({ status: 'inadimplente', temAcesso: true });

    const diasComCobranca: number[] = [];
    for (let dia = 1; dia <= 15; dia++) {
      const antes = s.provedor.pedidos.length;
      await s.passarDias(1);
      if (s.provedor.pedidos.length > antes) {
        diasComCobranca.push(dia);
        await s.responder('recusada');
      }
    }
    expect(diasComCobranca).toEqual([1, 4, 9]);
    const fim = await s.ver(id);
    expect(fim).toMatchObject({ status: 'cancelada', temAcesso: false });
    expect(fim.faturas[0]).toMatchObject({ status: 'incobravel', tentativas: 4 });
  });

  it('volta a ficar ativa quando uma nova tentativa passa', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    await s.responder('aprovada');
    await s.passarDias(31);
    await s.responder('recusada');
    await s.passarDias(1);
    await s.responder('aprovada');
    // O vencimento não anda por causa do atraso.
    expect(await s.ver(id)).toMatchObject({ status: 'ativa', periodoFim: '2027-03-10T12:00:00.000Z' });
  });

  it('cobra na hora quando o cliente troca o cartão', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    await s.responder('recusada');
    await s.api.put(`/api/assinaturas/${id}/cartao`).send({ cartao: 'cartao_novo' });
    expect(s.provedor.pedidos.at(-1)).toMatchObject({ cartao: 'cartao_novo', tentativa: 2 });
    await s.responder('aprovada');
    expect((await s.ver(id)).status).toBe('ativa');
  });
});

describe('cancelar', () => {
  it('mantém o acesso até o fim do período e não cobra de novo', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    await s.responder('aprovada');
    await s.api.post(`/api/assinaturas/${id}/cancelar`);
    await s.passarDias(30);
    expect(await s.ver(id)).toMatchObject({ status: 'ativa', cancelarNoFim: true, temAcesso: true });
    await s.passarDias(1);
    expect(await s.ver(id)).toMatchObject({ status: 'cancelada', temAcesso: false });
    expect(s.provedor.pedidos).toHaveLength(1);
  });

  it('dá para desistir de cancelar', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    await s.responder('aprovada');
    await s.api.post(`/api/assinaturas/${id}/cancelar`);
    expect((await s.api.post(`/api/assinaturas/${id}/manter`)).body.cancelarNoFim).toBe(false);
    expect((await s.api.post(`/api/assinaturas/${id}/manter`)).status).toBe(409);
    await s.passarDias(31);
    expect(s.provedor.pedidos).toHaveLength(2);
  });

  it('avisa quando o pagamento entra depois do cancelamento', async () => {
    const s = montar(pool);
    const id = await s.assinar();
    await s.api.post(`/api/assinaturas/${id}/cancelar`);
    await s.responder('aprovada');
    const a = await s.ver(id);
    expect(a.status).toBe('cancelada');
    expect(a.faturas[0].status).toBe('paga');
    expect(a.historico[0]).toMatchObject({ tipo: 'atencao' });
  });
});

it('calcula a receita mensal com planos anuais divididos por doze', async () => {
  const s = montar(pool);
  await s.assinar();
  await s.responder('aprovada');
  await s.assinar({ intervalo: 'anual', email: 'bia@exemplo.com' });
  await s.responder('aprovada');
  expect((await s.api.get('/api/metricas')).body).toMatchObject({
    receitaMensalCentavos: 5000 + 417,
    recebidoCentavos: 10_000,
    porStatus: { ativa: 2, cancelada: 0 },
  });
});
