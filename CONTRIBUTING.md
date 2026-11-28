# Como contribuir

1. Faça um fork e crie um branch.
2. Rode `npm ci && npm test`. Mudou a interface? Rode também `npm run web && npm run test:ui`.
3. Abra um pull request explicando o que mudou e, se possível, em qual aparelho testou.

Regras do projeto:

- Todo texto vindo da rede entra como nó de texto. Não use `innerHTML`.
- Todo método novo em `NativeBridge` precisa conferir o token.
- Não coloque nada sobre os players incorporados.
- Fonte de vídeo nova: trate em `src/core/sources.js`, escreva testes (incluindo domínios parecidos) e ajuste o `frame-src` da CSP se usar iframe.
- O Java não usa lambdas, porque o `dx` não as compila.
- Sem rastreadores, anúncios ou dependências proprietárias.

Ao contribuir, você concorda em licenciar o código sob GPL-3.0-or-later.
