# Contratos de laboratório RC1 — consulta sem escrita
Cópias dos módulos backend/index/pay-client de:
- Corridas: apoistecnologia-gif/apois-superapp @ ff741e570e6ff1b53e0f84dfc7023c4fe8c9414f
- Entregas: apoistecnologia-gif/apois-entregas @ 6114e0c2d0cda8ca06d4c6cb04eb36e1117d71ff
Branch hml/apois-pay-contract-20261204 em ambos. Consulta por GET derivado de snapshot autorizado, sem criar operação. Nenhuma integração em produção.

## Gateway HTTP local
Cópias exatas de gateway.mjs: Corridas `725308019ab366216fe6a127f2977ac287f99073`; Entregas `ed0f50a556986af8e925f5999651a58eff07486e`. Os módulos backend/index/pay-client permanecem inalterados. Teste HTTP usa três listeners loopback, dois bancos de origem sintéticos somente leitura e PAY SQLite/PostgreSQL descartável; não usa bancos dos aplicativos nem configurações de produção.

## Identidade JWT HML
Gateway e verificador copiados de Corridas `591d1c7c589b7c671a3cf233d570eb53fd0fd8d6` e Entregas `9b84cdd49d82e091f81f54e25cd86267ffb44a62`. Teste integrado utiliza RSA efêmera, emissor fictício, audiência distinta, expiração curta, rejeição de assinatura inválida, claims indevidos, algoritmos alternativos e identidade não sintética. Não conecta ao Supabase Auth nem confia em identidade real.
