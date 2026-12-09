# Pix direto da corrida — contrato HML

## Decisão vigente
O passageiro solicita a corrida; o motorista aceita e fica vinculado à corrida; o passageiro confirma no aplicativo que está disponível para embarcar; só então o backend apresenta o Pix da corrida. O passageiro paga diretamente à conta do motorista. O motorista verifica o crédito no próprio banco e declara o recebimento no aplicativo. No encontro físico, o PIN continua sendo validado pelo servidor para iniciar a viagem.

A confirmação de disponibilidade do passageiro é o gatilho de apresentação do Pix. Não esperar a chegada física para só então mostrar o código; não cobrar antes do aceite; não cobrar ao final da viagem.

## Implementação HML desta rodada
O módulo lab/ride-direct-pix.mjs cria uma máquina de estados SQLite isolada para o ciclo da tarifa, com:
- tarifa em centavos e versão recebidas somente do host confiável HML;
- aceite do motorista e snapshot imutável de motorista, titularidade/chave e versão;
- gatilho PASSENGER_READY para gerar um único BR Code estático e Pix Copia e Cola;
- TXID determinístico por corrida, idempotência persistente e histórico append-only;
- estados separados de corrida e pagamento;
- declaração de pagamento pelo passageiro e declaração de recebimento pelo motorista, sem chamar nenhuma delas de confirmação bancária;
- início da viagem bloqueado até declaração de recebimento integral pelo motorista e PIN validado pelo servidor;
- cancelamento seguro, contestação, revisão e declaração bilateral de devolução;
- proteção contra segunda emissão, troca de motorista/destinatário depois da emissão e alterações de valor/chave;
- comissão zero, sem custódia e sem chamadas Mercado Pago/C6 ou outro PSP.

O BR Code é exclusivamente HML e usa chave .invalid, não pagável. O código inclui ponto de iniciação 11 (Pix estático), valor, recebedor sintético, TXID e CRC16. Esta implementação produz o Pix Copia e Cola; não renderiza ainda a imagem QR e não integra a tela dos aplicativos.

## Limites e riscos que permanecem
Pix estático não tem expiração ou revogação controlada pela APOIS. Ocultar o QR no app após cancelamento não impede que uma cópia salva seja paga depois. Por isso, cancelamento após emissão entra em REVIEW_REQUIRED, não permite reatribuir o mesmo pedido nem gerar outro Pix. Pagamento tardio é registrado para revisão. Uma nova solicitação é outra corrida e não apaga o risco/protocolo da anterior.

PAYMENT_REPORTED é declaração do passageiro. DRIVER_DECLARED_RECEIVED é declaração do motorista após conferir o próprio banco. bankVerified permanece false em todos os estados: a APOIS não tem confirmação bancária autenticada da conta do motorista. Comprovante, print, push ou TXID não são tratados como prova de crédito.

A devolução é registrada como declaração do motorista e reconhecimento do passageiro; não executa transferência e não prova liquidação. Em divergência, o caso permanece em revisão. Não existe bloqueio automático de futuras corridas, negativação ou cobrança automática nesta etapa.

## Fora do escopo desta rodada
- Nenhuma chave real, QR pagável, transferência, webhook bancário ou consulta de saldo.
- Nenhuma integração com Superapp, Cliente ou Motorista.
- Nenhuma migration ou alteração de banco de produção.
- Nenhuma ativação de política de compensação ou penalidade.
- O laboratório de duas parcelas lab/direct-pix-protection.mjs permanece suspenso e não é reutilizado.

## Próximos gates
1. Validar o contrato com vetores independentes/oficiais do BR Code e a renderização QR no aplicativo.
2. [CONCLUÍDO EM HML] Implementada persistência PostgreSQL (migration 022), row locks, idempotência concorrente, ACL, eventos append-only e backup/restore; CI 48424583468 e 48424592229 aprovadas.
3. Integrar ao backend/app Motorista somente após titularidade da chave validada por mecanismo autorizado e ambiente HML segregado/RLS/ACL.
4. Homologar fisicamente no Motorista; somente depois integrar Cliente.
5. Finalizar telemetria e o trilho separado de compensação por cancelamento, mantendo os parâmetros HML fora de produção até revisão jurídica e decisão comercial.
6. Definir suporte, tratamento de pagamentos tardios/duplicados, exceções, revisão e devolução operacional antes de produção.

Nenhuma etapa deste laboratório representa homologação bancária, confirmação de pagamento ou autorização de produção.


## Persistência PostgreSQL HML — concluída em laboratório
O adaptador PG e a migration 022 espelham o contrato SQLite em banco PostgreSQL descartável, com lock por corrida, idempotência, eventos append-only e guardas de snapshot. CI push 48424583468 e PR 48424592229 aprovadas: Node 22/24, PostgreSQL, concorrência, ACL, browser HML e backup/restore. Permanecem bloqueados banco produtivo, integração bancária e integração de aplicativos.
