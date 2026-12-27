import { z } from 'zod';

export const STATUS = ['pendente', 'teste', 'ativa', 'inadimplente', 'cancelada'] as const;

export const novoPlanoSchema = z.object({
  nome: z.string().trim().min(2).max(60),
  precoCentavos: z.number().int().min(1).max(100_000_000),
  intervalo: z.enum(['mensal', 'anual']),
  diasTeste: z.number().int().min(0).max(90).default(0),
});

export const planoSchema = novoPlanoSchema.extend({ id: z.number().int(), diasTeste: z.number().int() });

const cartao = z.string().trim().regex(/^cartao_[a-z0-9_]{2,60}$/, 'envie o identificador do cartão, nunca o número');

export const novaAssinaturaSchema = z.object({
  cliente: z.object({
    nome: z.string().trim().min(2).max(100),
    email: z.email().toLowerCase(),
  }),
  planoId: z.number().int().positive(),
  cartao,
});

export const trocaCartaoSchema = z.object({ cartao });
export const cancelamentoSchema = z.object({ imediato: z.boolean().default(false) });
export const filtrosSchema = z.object({ status: z.enum(STATUS).optional() });

export const assinaturaSchema = z.object({
  id: z.number().int(),
  cliente: z.object({ nome: z.string(), email: z.string() }),
  plano: planoSchema,
  status: z.enum(STATUS),
  temAcesso: z.boolean(),
  periodoInicio: z.string(),
  periodoFim: z.string(),
  cancelarNoFim: z.boolean(),
  criadaEm: z.string(),
  canceladaEm: z.string().nullable(),
});

export const faturaSchema = z.object({
  id: z.number().int(),
  valorCentavos: z.number().int(),
  periodoInicio: z.string(),
  periodoFim: z.string(),
  status: z.enum(['aberta', 'paga', 'incobravel', 'cancelada']),
  tentativas: z.number().int(),
  proximaTentativa: z.string().nullable(),
  pagaEm: z.string().nullable(),
});

export const detalheSchema = assinaturaSchema.extend({
  faturas: z.array(faturaSchema),
  historico: z.array(z.object({ tipo: z.string(), descricao: z.string(), em: z.string() })),
});

export const metricasSchema = z.object({
  receitaMensalCentavos: z.number().int(),
  recebidoCentavos: z.number().int(),
  porStatus: z.record(z.enum(STATUS), z.number().int()),
});

export type Status = (typeof STATUS)[number];
export type NovoPlano = z.infer<typeof novoPlanoSchema>;
export type Plano = z.infer<typeof planoSchema>;
export type NovaAssinatura = z.infer<typeof novaAssinaturaSchema>;
export type Assinatura = z.infer<typeof assinaturaSchema>;
export type Fatura = z.infer<typeof faturaSchema>;
export type Detalhe = z.infer<typeof detalheSchema>;
export type Metricas = z.infer<typeof metricasSchema>;
