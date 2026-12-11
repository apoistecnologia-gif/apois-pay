# Continuidade operacional — laboratório, não produção
Escopo: API local de simulação, bancos isolados, nenhum dado bancário ou valor real. Responsável deve ser designado pela APOIS antes de qualquer piloto.
 
## Incidente
1. Interromper worker local e novas entradas, preservar banco e logs; não reprocessar eventos externos nem alterar estados para forçar sucesso.
2. Identificar commit, versão e horário, verificar fila, divergências e auditoria. Em suspeita de credencial exposta, revogar no provedor correspondente, substituir segredos por canal seguro e reiniciar somente o ambiente HML.
3. Restaurar cópia em banco isolado, nunca sobre a única cópia. Usar pg_dump/pg_restore ou backup SQLite consistente, não copiar arquivo SQLite ativo ignorando WAL. Comparar contagens, totais, amostras de evidências e permissões. Testar replay e conciliação antes de retomar simulação.
4. Registrar causa, ações, operador, impacto, evidências, aprovação da retomada e medidas preventivas.
 
CI verifica backup/restore sintético, não política de retenção, criptografia, restauração em infraestrutura real, RTO ou RPO. Metas devem ser definidas e medidas em HML antes de produção. Não contratar infraestrutura sem autorização.
 
## Bloqueios para operação real
- Contrato e homologação PSP com recebimento direto por recebedor, KYC PF/PJ, tarifas, estorno e chargeback, sem custódia própria e sem comissão APOIS.
- Teste autenticado em sandbox autorizado, autenticação de webhooks, validação de extrato independente, idempotência externa e tratamento de timeout ambíguo.
- Identidade corporativa, MFA obrigatório, TLS, gestão de segredos, revogação de acesso e auditoria persistente protegida, segregação de ambientes e revisão de código.
- Integrar backends reais somente em ambiente HML segregado; validar regras de cobrança, descontos, frete, mensalidade e momento de autorização.
- Análise jurídica/regulatória, contabilidade, proteção de dados, continuidade com metas verificadas, testes de carga, incidentes e aceite formal. Não declarar produto pronto para produção apenas por CI verde.

## Auditoria de prontidão 0.9
A aprovação de CI demonstra comportamento em laboratório, não homologação PSP. Antes de qualquer 1.0 operacional, evidenciar matriz de ameaças, segregação e revisão independente, configuração estrita por padrão, identidade de operador real, recuperação medida e teste de carga. O modo individual local não é serviço corporativo de autenticação distribuído. Não publicar banco, API ou painel na internet.

## Matriz de riscos — RC1
| Risco | Controle testado em HML | Lacuna antes de produção |
|---|---|---|
| Acesso administrativo indevido | Individual + TOTP, replay persistente, sessão local | IdP corporativo, phishing-resistant MFA, revogação distribuída |
| Acesso cruzado | RBAC, 404 uniforme strict | Identidade de serviço e autorização real no backend dos apps |
| Duplicação | Idempotência, transação e fila local | Idempotência e timeout ambíguo do PSP |
| Divergência financeira | Split inteiro, extrato simulado, revisão | Extrato bancário independente, regras comerciais e contábeis |
| Falha do processo | Reabertura dos bancos, backup/restore CI | RTO/RPO medidos, recuperação de desastre, backup criptografado |
| Exposição de rede | Loopback e Host restrito | TLS, firewall, rede segregada, gestão de segredos |
| Sobrecarga | Carga bounded 400 requisições | Teste de capacidade com SLO, monitoramento e alertas |
| Operação externa indevida | Simulador, sandbox GET desabilitado | Contrato PSP, KYC, homologação formal e análise jurídica |

Decisão: RC1 exclusivamente local; operação real NÃO LIBERADA.
