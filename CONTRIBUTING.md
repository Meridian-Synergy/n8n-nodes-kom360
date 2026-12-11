# Contributing to n8n-nodes-kom360

Bug fixes and improvements are welcome.

1. Open an issue first for anything larger than a small fix.
2. The node must stay **eligible for n8n verification**: no runtime dependencies, no MCP client
   in the node (use the Kom360 REST API under `/v1/agent`), and `npm run lint` must pass.
3. Every operation must map to a real, documented Kom360 route
   ([API reference](https://api.kom360.com/docs)). Do not invent routes or fields.
4. Use fictitious data only (`example.org`). Never commit a Kom360 key (`k360_…`).
5. Before opening a pull request:

   ```bash
   npm ci
   npm run lint
   npm run build
   npm test
   ```

The CI runs the same checks; a maintainer reviews every pull request before merge. By
contributing, you agree that your contribution is licensed under the MIT license of this
repository. For security issues, see [SECURITY.md](SECURITY.md).
