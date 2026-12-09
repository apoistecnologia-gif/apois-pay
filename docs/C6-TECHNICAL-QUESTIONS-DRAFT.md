# Consulta técnica — ENVIADA em 08/12/2026
Registro: envio confirmado; resposta ainda pendente na consulta desta sessão. Texto encaminhado preservado abaixo.
Para: homologacaoapi@c6bank.com
Assunto: APOIS PAY — esclarecimentos técnicos para homologação Pix e Pix Automático

Prezada equipe de homologação,

A APOIS TECNOLOGIA E MOBILIDADE LTDA está preparando a homologação do software APOIS PAY para cobrança de mensalidades próprias de motoristas e estabelecimentos, com Pix imediato, Pix Automático, consulta de extratos, conciliação e devoluções dessas receitas. Os pagamentos das corridas são feitos diretamente aos motoristas, sem trânsito ou custódia de valores pela APOIS. Não utilizaremos cartões no escopo inicial.

Já realizamos testes autenticados em sandbox com mTLS e OAuth. Antes de prosseguir com as etapas de criação de recorrências, solicitamos esclarecimentos:

1. O roteiro v3.0 PA_02_03 indica POST /pix/webhookrec e HTTP 201; o OpenAPI Pix Automático 1.0.0 descreve PUT /webhookrec e HTTP 200. Qual procedimento deve prevalecer na homologação?
2. Em POST /rec, o schema RecBase apresenta idRec e retentativa como obrigatórios, enquanto os exemplos omitem idRec e usam politicaRetentativa. Em POST /locrec, PayloadLocationRecGerada exige tipo, mas a propriedade não aparece no schema e no exemplo. Podem confirmar o body aceito para a Jornada 2 e a resposta esperada?
3. Quais dados de devedor fictício e procedimentos são autorizados no sandbox para criar a recorrência, simular consentimento, rejeição, revogação, cobrança recorrente e falha/retry, sem movimentar valores reais? Existe um simulador oficial de aceite e liquidação?
4. Qual mecanismo oficial autentica as entregas dos webhooks de recorrência, cobrança recorrente e Pix (mTLS de entrada, assinatura, certificados/chaves, cabeçalhos e política de rotação)? Pedimos schema de callback, exemplos, requisitos TLS, critérios de resposta, reentrega, deduplicação e procedimento de teste.
5. As consultas GET /v2/pix/rec e /v2/pix/cobr retornaram HTTP 404 no sandbox. Há diferença de disponibilidade, rota, parâmetros ou escopos? Existe mecanismo oficial de localizar uma criação cujo retorno se perdeu, sem repetir POST /locrec ou POST /rec?
6. No teste P_01_01, a criação de uma única cobrança fictícia retornou HTTP 200, embora roteiro e OpenAPI indiquem 201. A consulta P_01_04 posterior retornou 200 com os dados correspondentes. Como registrar essa divergência sem repetir a criação? O token de sessão retornou expires_in=600, enquanto o roteiro exemplifica 300; confirmam o valor vigente?
7. TR_01 e TR_02 retornaram HTTP 200, mas a estrutura não correspondeu à forma esperada pelo nosso validador; P_03_04 retornou HTTP 502. Como esses casos são tratados quando as respectivas operações não fazem parte do escopo inicial?
8. Podemos limitar a homologação aos módulos autenticação, extrato, Pix e Pix Automático Jornada 2, deixando os demais sem seleção conforme a introdução do roteiro? Quais casos são obrigatórios dentro de cada módulo selecionado? Qual sanitização é aceita no response body, principalmente tokens, chaves Pix, QR Codes e dados pessoais? Como registrar listas sem registros e respostas divergentes?
9. Quais condições comerciais e tarifas se aplicam às mensalidades próprias por Pix e Pix Automático e quais etapas adicionais são necessárias para autorização de produção?

Aguardamos a orientação para completar o roteiro com os resultados reais, sem repetir operações de criação já efetuadas e sem iniciar movimentação real de valores.

Atenciosamente,
APOIS TECNOLOGIA E MOBILIDADE LTDA
Equipe APOIS PAY

Nota interna histórica (não enviada): confirmar destinatário e identidade do responsável, validar escopo e revisar eventual anexo. Não incluir token, certificado, chave, CPF/CNPJ de terceiros, extrato bruto ou QR Code. Não enviar sem autorização expressa. Não anexar matriz interna com links privados automaticamente.

Não reenviar automaticamente. Nenhuma autorização de operação financeira decorre deste envio.
