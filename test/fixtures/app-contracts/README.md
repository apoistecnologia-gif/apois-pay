# Contratos de laboratório RC1 — consulta sem escrita
Cópias dos módulos backend/index/pay-client de:
- Corridas: apoistecnologia-gif/apois-superapp @ ff741e570e6ff1b53e0f84dfc7023c4fe8c9414f
- Entregas: apoistecnologia-gif/apois-entregas @ 6114e0c2d0cda8ca06d4c6cb04eb36e1117d71ff
Branch hml/apois-pay-contract-20261204 em ambos. Consulta por GET derivado de snapshot autorizado, sem criar operação. Nenhuma integração em produção.

## Gateway HTTP local
Cópias exatas de gateway.mjs: Corridas `725308019ab366216fe6a127f2977ac287f99073`; Entregas `ed0f50a556986af8e925f5999651a58eff07486e`. Os módulos backend/index/pay-client permanecem inalterados. Teste HTTP usa três listeners loopback, dois bancos de origem sintéticos somente leitura e PAY SQLite/PostgreSQL descartável; não usa bancos dos aplicativos nem configurações de produção.
