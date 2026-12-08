# Portão de integração operacional — HML RC1
**Estado:** laboratório local, produção e PSP externos bloqueados. Nenhum deploy autorizado nesta rodada.

## Contratos comprováveis no laboratório
- Corridas: snapshot de corrida finalizada, Pix, motorista atribuído, tarifa em centavos no servidor, nenhum identificador de pagamento externo. Sem comissão da plataforma.
- Entregas: pedido e delivery_job entregues e vinculados, Pix, valor total e remuneração do entregador no servidor. Sem comissão da plataforma.
- GET somente leitura vinculado à titularidade e snapshot; POST idempotente, sem cobrança ou liquidação. Mensalidades independentes.
- JWT RSA de laboratório com chave pública fixa, emissor e audiência explícitos, sujeito sintético e expiração; token de serviço distinto por modalidade. Não é JWT real de Supabase.

## Condições para piloto segregado
1. Criar ou identificar bancos e projetos de HML exclusivos e autorizados, sem replicar dados pessoais de produção. Confirmar schemas reais, RLS e permissões; construir loaders de leitura com titularidade e vínculo comprovados no servidor. Não aceitar IDs/valores de cliente como fonte de verdade.
2. Validar identidade com o emissor oficial do ambiente segregado, chave e algoritmo aprovados, emissor/audiência, expiração e usuário ativo/revogação. Mapear UUID real de HML para referência interna sem permitir colisão ou acesso cruzado. Não usar o verificador sintético como autenticação real.
3. Definir transporte privado autenticado e TLS, DNS/allowlist, rotação de segredo, timeouts e limites. A API atual aceita apenas loopback; não abrir host/porta por conveniência. Separar tokens de serviço e credenciais de operador.
4. Definir com produto o ciclo de pagamento: os gateways atuais só calculam pós-conclusão. Entregas possui cobrança anterior à entrega; Corridas tem endpoints de provedores aposentados. Não reativar rotas aposentadas, não marcar pedido pago por mock e não substituir fluxo ativo.
5. Validar instituição/PSP, repasses diretos, titularidade, tarifas, condições contratuais, webhook, conciliação e tratamento de divergências com evidência autenticada; não assumir custódia de recursos de parceiros. Aguardar autorização/credenciais sandbox e documentação confirmada.
6. Homologar com dados sintéticos em ambiente isolado: expiração, revogação, acesso cruzado, idempotência, falhas e recuperação, reprocessamento, conservação, segregação, observabilidade sem PII/segredos e rollback. Revisão independente de segurança e aprovação expressa antes de produção.

## Evidências exigidas
HEADs/branches e CI dos três repositórios, prova de segregação dos ambientes, documentação de contratos e matriz de testes, resultados reais sanitizados. Mocks não preenchem formulário oficial do C6. Bloquear qualquer operação real até todos os requisitos correspondentes serem verificados. Nenhuma contratação ou alteração em main.

## Decisão do proprietário — lançamento sem cartões (08/12/2026)
Não trabalhar inicialmente com cartão de crédito ou débito. No escopo da integração bancária inicial, priorizar Pix imediato, Pix Automático para mensalidades próprias da APOIS, consulta/conciliação, devolução Pix controlada e, se necessário, checkout exclusivamente Pix. Adiar checkout de cartão, checkout transparente de cartão/SDK, tokenização, autorização, captura, parcelamento, cancelamentos/chargebacks específicos de cartão e testes comerciais de cartão. Preservar código, contratos, mocks, evidências históricas e arquitetura multibanco; não remover nem reativar métodos de pagamento dos aplicativos fora desta frente. Não oferecer cartão nas interfaces de lançamento nem ativar rotas de cartão; revisão efetiva das interfaces dos apps ainda necessária antes do lançamento. Tarifas C_07 já coletadas permanecem evidências históricas do sandbox, não tabela comercial nem autorização de uso. Não repetir consultas de tarifas de cartão como prioridade. No roteiro do C6, selecionar APIs/casos aplicáveis ao escopo real, deixar os casos não aplicáveis em branco até orientação do banco, nunca declarar aprovados. BolePix continua não prioritário. Agendamento exige aprovação humana; não assumir split, repasse direto nem custódia de recursos de terceiros. Nenhuma transação real ou produção sem autorização e homologação. Manter esta decisão cumulativamente em próximos chats e documentação.
