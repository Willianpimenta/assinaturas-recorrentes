import type {
  Assinatura,
  Detalhe,
  Fatura,
  Metricas,
  NovaAssinatura,
  Plano,
  Status,
} from '../../src/modules/assinaturas/assinaturas-schema';

export type { Assinatura, Detalhe, Fatura, Metricas, Plano, Status };

export interface Relogio {
  agora: string;
  simulado: boolean;
}

export const NOME_STATUS: Record<Status, string> = {
  ativa: 'Ativa',
  teste: 'Em teste',
  inadimplente: 'Pagamento atrasado',
  pendente: 'Aguardando pagamento',
  cancelada: 'Cancelada',
};

export const CARTOES = {
  cartao_ok: 'Aprova sempre',
  cartao_instavel: 'Recusa duas vezes e depois aprova',
  cartao_sem_saldo: 'Recusa sempre, sem saldo',
  cartao_vencido: 'Recusa sempre, vencido',
};

async function pedir<T>(caminho: string, metodo = 'GET', corpo?: unknown): Promise<T> {
  const resposta = await fetch(`/api${caminho}`, {
    method: metodo,
    headers: corpo ? { 'Content-Type': 'application/json' } : undefined,
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const dados = await resposta.json().catch(() => null);
  if (!resposta.ok) throw new Error(dados?.mensagem ?? 'Não foi possível falar com o servidor.');
  return dados as T;
}

export const api = {
  relogio: () => pedir<Relogio>('/relogio'),
  avancar: (dias: number) => pedir<Relogio>('/relogio/avancar', 'POST', { dias }),
  planos: () => pedir<Plano[]>('/planos'),
  assinaturas: () => pedir<Assinatura[]>('/assinaturas'),
  assinatura: (id: number) => pedir<Detalhe>(`/assinaturas/${id}`),
  metricas: () => pedir<Metricas>('/metricas'),
  assinar: (nova: NovaAssinatura) => pedir<Detalhe>('/assinaturas', 'POST', nova),
  cancelar: (id: number, imediato: boolean) => pedir<Detalhe>(`/assinaturas/${id}/cancelar`, 'POST', { imediato }),
  manter: (id: number) => pedir<Detalhe>(`/assinaturas/${id}/manter`, 'POST'),
  trocarCartao: (id: number, cartao: string) => pedir<Detalhe>(`/assinaturas/${id}/cartao`, 'PUT', { cartao }),
};

export const reais = (centavos: number) =>
  (centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export const dia = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' });

export const diaCompleto = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { dateStyle: 'long' });

export const preco = (p: Plano) => `${reais(p.precoCentavos)} por ${p.intervalo === 'mensal' ? 'mês' : 'ano'}`;

/** O resultado chega por webhook, então dá um instante antes de consultar de novo. */
export const esperarWebhook = () => new Promise((ok) => setTimeout(ok, 250));
