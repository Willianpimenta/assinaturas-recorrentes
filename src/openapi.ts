import { z } from 'zod';
import {
  assinaturaSchema,
  cancelamentoSchema,
  detalheSchema,
  filtrosSchema,
  metricasSchema,
  novaAssinaturaSchema,
  novoPlanoSchema,
  planoSchema,
  trocaCartaoSchema,
} from './modules/assinaturas/assinaturas-schema.js';
import { eventoSchema } from './modules/cobranca/cobranca-service.js';

const esquema = (s: z.ZodType, io: 'input' | 'output' = 'output') => {
  const { $schema, ...resto } = z.toJSONSchema(s, { io });
  return resto;
};
const json = (schema: object) => ({ content: { 'application/json': { schema } } });
const ref = (nome: string) => ({ $ref: `#/components/schemas/${nome}` });
const corpo = (nome: string, required = true) => ({ required, ...json(ref(nome)) });
const ok = (nome: string, description = 'Sucesso') => ({ description, ...json(ref(nome)) });
const lista = (nome: string) => ({ description: 'Lista', ...json({ type: 'array', items: ref(nome) }) });
const erro = (description: string) => ({ description, ...json(ref('Erro')) });
const consulta = Object.entries(esquema(filtrosSchema, 'input').properties ?? {}).map(([name, schema]) => ({
  name,
  in: 'query',
  schema,
}));
const id = { name: 'id', in: 'path', required: true, schema: { type: 'integer' } };

/** Gerado dos mesmos esquemas Zod que validam a entrada, então não fica desatualizado. */
export const documentoOpenApi = {
  openapi: '3.1.0',
  info: {
    title: 'Assinaturas recorrentes',
    version: '1.0.0',
    description: 'Planos, assinaturas, faturas e webhooks de pagamento.',
  },
  servers: [{ url: '/api' }],
  paths: {
    '/planos': {
      get: { summary: 'Lista planos', responses: { 200: lista('Plano') } },
      post: {
        summary: 'Cria um plano',
        requestBody: corpo('NovoPlano'),
        responses: { 201: ok('Plano'), 409: erro('Nome repetido') },
      },
    },
    '/assinaturas': {
      get: { summary: 'Lista assinaturas', parameters: consulta, responses: { 200: lista('Assinatura') } },
      post: {
        summary: 'Assina um plano',
        requestBody: corpo('NovaAssinatura'),
        responses: { 201: ok('Detalhe'), 404: erro('Plano não encontrado'), 409: erro('Já assina este plano') },
      },
    },
    '/assinaturas/{id}': {
      get: {
        summary: 'Assinatura com faturas e histórico',
        parameters: [id],
        responses: { 200: ok('Detalhe'), 404: erro('Não encontrada') },
      },
    },
    '/assinaturas/{id}/cancelar': {
      post: {
        summary: 'Cancela no fim do período ou na hora',
        parameters: [id],
        requestBody: corpo('Cancelamento', false),
        responses: { 200: ok('Detalhe'), 409: erro('Já cancelada') },
      },
    },
    '/assinaturas/{id}/manter': {
      post: {
        summary: 'Desfaz o cancelamento marcado',
        parameters: [id],
        responses: { 200: ok('Detalhe'), 409: erro('Nada para desfazer') },
      },
    },
    '/assinaturas/{id}/cartao': {
      put: {
        summary: 'Troca o cartão e cobra o que estiver pendente',
        parameters: [id],
        requestBody: corpo('TrocaCartao'),
        responses: { 200: ok('Detalhe'), 409: erro('Já cancelada') },
      },
    },
    '/metricas': { get: { summary: 'Receita e situação das assinaturas', responses: { 200: ok('Metricas') } } },
    '/webhooks/pagamentos': {
      post: {
        summary: 'Recebe o resultado de uma cobrança',
        parameters: [
          {
            name: 'X-Assinatura',
            in: 'header',
            required: true,
            description: 't=instante,v1=HMAC-SHA256 de "instante.corpo"',
            schema: { type: 'string' },
          },
        ],
        requestBody: corpo('EventoPagamento'),
        responses: { 200: { description: 'Recebido (repetidos também)' }, 401: erro('Assinatura inválida') },
      },
    },
  },
  components: {
    schemas: {
      Plano: esquema(planoSchema),
      NovoPlano: esquema(novoPlanoSchema, 'input'),
      NovaAssinatura: esquema(novaAssinaturaSchema, 'input'),
      Assinatura: esquema(assinaturaSchema),
      Detalhe: esquema(detalheSchema),
      Cancelamento: esquema(cancelamentoSchema, 'input'),
      TrocaCartao: esquema(trocaCartaoSchema, 'input'),
      Metricas: esquema(metricasSchema),
      EventoPagamento: esquema(eventoSchema, 'input'),
      Erro: {
        type: 'object',
        required: ['codigo', 'mensagem'],
        properties: { codigo: { type: 'string' }, mensagem: { type: 'string' } },
      },
    },
  },
};
