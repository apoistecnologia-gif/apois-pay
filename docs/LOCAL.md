# Executar somente localmente

Requer Node 22.13+ ou Node 24. Instale as dependências travadas com npm ci --ignore-scripts. SQLite usa o módulo nativo node:sqlite; em Node 22 pode emitir aviso experimental.

```bash
npm test
export APOIS_PAY_API_TOKEN="$(node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))")"
npm start
```

Em PowerShell: `$env:APOIS_PAY_API_TOKEN = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` e `npm start`.

A API escuta somente 127.0.0.1:3215 por padrão. Use dados fictícios. O arquivo SQLite local não deve ser enviado ao GitHub.

Não há deploy, PSP integrado, dinheiro real nem API pública. O painel local somente leitura está em /admin. Para PostgreSQL descartável, veja HML-0.3.md. Consulte ARCHITECTURE.md para o contrato e as lacunas.

Para MFA, recebíveis, relatórios e cliente de backend, consulte HML-0.4.md.

Para ajustes fictícios e migração 004, consulte HML-0.5.md.
