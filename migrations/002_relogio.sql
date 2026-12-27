-- Usada só com SIMULACAO=true, para avançar o tempo na demonstração.
CREATE TABLE relogio_simulado (
  unica         BOOLEAN PRIMARY KEY DEFAULT true CHECK (unica),
  dias_a_frente INT NOT NULL DEFAULT 0
);
INSERT INTO relogio_simulado DEFAULT VALUES;
