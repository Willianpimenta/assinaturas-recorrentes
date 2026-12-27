import { useState } from 'react';
import { Selo } from './App';
import { api, CARTOES, type Detalhe, dia, diaCompleto, esperarWebhook, type Fatura, preco, reais } from './api';

const NOME_FATURA: Record<Fatura['status'], string> = {
  aberta: 'Em aberto',
  paga: 'Paga',
  incobravel: 'Não paga',
  cancelada: 'Cancelada',
};

export function Ficha({ assinatura: a, aoMudar }: { assinatura: Detalhe; aoMudar: () => Promise<void> }) {
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const viva = a.status !== 'cancelada';
  const cancelaNaHora = a.status === 'pendente' || a.status === 'inadimplente';

  async function executar(acao: () => Promise<unknown>) {
    setOcupado(true);
    setErro('');
    try {
      await acao();
      await esperarWebhook();
      await aoMudar();
    } catch (e) {
      setErro((e as Error).message);
    }
    setOcupado(false);
  }

  return (
    <section className="ficha" aria-label={`Assinatura de ${a.cliente.nome}`}>
      <header>
        <div>
          <h2>{a.cliente.nome}</h2>
          <p>{a.cliente.email}</p>
        </div>
        <Selo status={a.status} />
      </header>
      <p className="situacao">
        {a.plano.nome}, {preco(a.plano)}.{' '}
        {a.temAcesso ? `Acesso liberado, período até ${diaCompleto(a.periodoFim)}.` : 'Sem acesso.'}
      </p>

      {viva && (
        <div className="acoes">
          <label>
            Trocar cartão
            <select
              value=""
              disabled={ocupado}
              onChange={(e) => {
                const cartao = e.target.value;
                void executar(() => api.trocarCartao(a.id, cartao));
              }}
            >
              <option value="" disabled>Escolha um cartão de teste</option>
              {Object.entries(CARTOES).map(([valor, nome]) => (
                <option key={valor} value={valor}>{nome}</option>
              ))}
            </select>
          </label>
          {a.cancelarNoFim ? (
            <button type="button" className="botao" disabled={ocupado} onClick={() => executar(() => api.manter(a.id))}>
              Manter assinatura
            </button>
          ) : (
            <button
              type="button"
              className="botao"
              disabled={ocupado}
              onClick={() => executar(() => api.cancelar(a.id, false))}
            >
              {cancelaNaHora ? 'Cancelar agora' : 'Cancelar no fim do período'}
            </button>
          )}
        </div>
      )}
      {erro && <p className="erro" role="alert">{erro}</p>}

      <div className="metades">
        <div>
          <h3>O que aconteceu</h3>
          <ol className="historico">
            {a.historico.map((h, i) => (
              <li key={`${h.em}-${i}`} className={h.tipo}>
                <time dateTime={h.em}>{dia(h.em)}</time>
                <span>{h.descricao}</span>
              </li>
            ))}
          </ol>
        </div>
        <div>
          <h3>Faturas</h3>
          {a.faturas.length === 0 && <p className="vazio">A primeira sai quando o teste terminar.</p>}
          <ul className="faturas">
            {a.faturas.map((f) => (
              <li key={f.id}>
                <span>
                  <strong>{reais(f.valorCentavos)}</strong>
                  <small>{dia(f.periodoInicio)} a {dia(f.periodoFim)}</small>
                </span>
                <span className="direita">
                  <span className={`fatura ${f.status}`}>{NOME_FATURA[f.status]}</span>
                  <small>
                    {f.proximaTentativa
                      ? `nova tentativa em ${dia(f.proximaTentativa)}`
                      : `${f.tentativas} ${f.tentativas === 1 ? 'tentativa' : 'tentativas'}`}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
