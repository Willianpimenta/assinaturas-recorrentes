import { useCallback, useEffect, useState } from 'react';
import {
  type Assinatura,
  api,
  type Detalhe,
  dia,
  diaCompleto,
  type Metricas,
  NOME_STATUS,
  preco,
  type Relogio,
  reais,
  type Status,
} from './api';
import { Ficha } from './Ficha';
import { NovaAssinatura } from './NovaAssinatura';

const SALTOS = [
  { dias: 1, nome: '1 dia' },
  { dias: 7, nome: '7 dias' },
  { dias: 30, nome: '30 dias' },
];

export function App() {
  const [relogio, setRelogio] = useState<Relogio | null>(null);
  const [lista, setLista] = useState<Assinatura[] | null>(null);
  const [metricas, setMetricas] = useState<Metricas | null>(null);
  const [aberta, setAberta] = useState<Detalhe | null>(null);
  const [avancando, setAvancando] = useState(false);
  const [criando, setCriando] = useState(false);
  const [erro, setErro] = useState('');

  const carregar = useCallback(async (id?: number) => {
    try {
      const [r, l, m] = await Promise.all([api.relogio(), api.assinaturas(), api.metricas()]);
      setRelogio(r);
      setLista(l);
      setMetricas(m);
      const alvo = id ?? l[0]?.id;
      setAberta(alvo ? await api.assinatura(alvo) : null);
      setErro('');
    } catch (e) {
      setErro((e as Error).message);
    }
  }, []);
  useEffect(() => void carregar(), [carregar]);

  async function avancar(dias: number) {
    setAvancando(true);
    try {
      await api.avancar(dias);
      await carregar(aberta?.id);
    } catch (e) {
      setErro((e as Error).message);
    }
    setAvancando(false);
  }

  return (
    <>
      <header className="topo">
        <h1>
          <img src="/icone.svg" alt="" width="32" height="32" /> Assinaturas
        </h1>
        {relogio && (
          <div className="relogio">
            <p>
              {relogio.simulado ? 'Hoje, na simulação: ' : 'Hoje: '}
              <strong>{diaCompleto(relogio.agora)}</strong>
            </p>
            {relogio.simulado && (
              <div role="group" aria-label="Avançar o tempo">
                <span>{avancando ? 'Avançando...' : 'Avançar'}</span>
                {SALTOS.map(({ dias, nome }) => (
                  <button key={dias} type="button" disabled={avancando} onClick={() => avancar(dias)}>
                    {nome}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </header>

      <main>
        {erro && <p className="erro" role="alert">{erro}</p>}
        <div className="numeros">
          <dl>
            <div>
              <dt>Receita mensal</dt>
              <dd>{metricas ? reais(metricas.receitaMensalCentavos) : ' '}</dd>
            </div>
            <div>
              <dt>Já recebido</dt>
              <dd>{metricas ? reais(metricas.recebidoCentavos) : ' '}</dd>
            </div>
            <div>
              <dt>Ativas</dt>
              <dd>{metricas?.porStatus.ativa}</dd>
            </div>
            <div>
              <dt>Com pagamento atrasado</dt>
              <dd>{metricas?.porStatus.inadimplente}</dd>
            </div>
          </dl>
          <button type="button" className="botao forte" onClick={() => setCriando(true)}>
            Nova assinatura
          </button>
        </div>

        <div className="colunas">
          <ul className="lista">
            {lista?.map((a) => (
              <li key={a.id}>
                <button
                  type="button"
                  aria-current={aberta?.id === a.id ? 'true' : undefined}
                  onClick={() => void carregar(a.id)}
                >
                  <span>
                    <strong>{a.cliente.nome}</strong>
                    <small>{a.plano.nome}, {preco(a.plano)}</small>
                  </span>
                  <span className="direita">
                    <Selo status={a.status} />
                    <small>{proximoPasso(a)}</small>
                  </span>
                </button>
              </li>
            ))}
            {lista?.length === 0 && <li className="vazio">Nenhuma assinatura ainda. Crie a primeira e avance o tempo.</li>}
          </ul>
          {aberta && <Ficha key={aberta.id} assinatura={aberta} aoMudar={() => carregar(aberta.id)} />}
        </div>
      </main>

      {criando && (
        <NovaAssinatura
          aoFechar={() => setCriando(false)}
          aoCriar={(id) => {
            setCriando(false);
            void carregar(id);
          }}
        />
      )}
    </>
  );
}

function proximoPasso(a: Assinatura): string {
  if (a.status === 'cancelada') return a.canceladaEm ? `em ${dia(a.canceladaEm)}` : '';
  if (a.cancelarNoFim) return `encerra em ${dia(a.periodoFim)}`;
  if (a.status === 'teste') return `teste até ${dia(a.periodoFim)}`;
  if (a.status === 'ativa') return `renova em ${dia(a.periodoFim)}`;
  return 'em nova tentativa';
}

export function Selo({ status }: { status: Status }) {
  return <span className={`selo ${status}`}>{NOME_STATUS[status]}</span>;
}
