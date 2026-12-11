# n8n-nodes-kom360 (branch `essai/operations-mcp`)

Trial branch, not for publication. On top of the REST operations of `main`, the Kom360 node
also calls the Kom360 MCP server (`POST /mcp`, JSON-RPC `tools/call`) for the agent loop:
Get Status, Get Tasks Due, Start Job, Get Brief, Reserve Gesture, Record Gesture, Finish Job,
Get Publications Due, Record Publication; the trigger adds "Publication Due".

It works (tested against a local Kom360 API on n8n 2.49.6), but the n8n community-node linter
refuses it: rule `@n8n/community-nodes/no-mcp-protocol-client` ("a package that only proxies an
MCP server duplicates a built-in [...] the package is not currently eligible for verification").
These operations can enter `main` once the Kom360 REST API exposes the agent loop to instance keys.
