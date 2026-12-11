# Examples

- `boucle-agent-rest.json`: the agent loop with the **Kom360** node only (resource **Agent Loop**, REST
  `/v1/agent`, no MCP): guide, declaration, status, tasks due, a refused then an opened job, brief,
  a gesture reserved and recorded, the same gesture refused (`already_done`), job finished, publications
  due, one recorded as published, an incident. No key inside: after import, select your **Kom360 API**
  credential on each node.
- `mcp-client-taches-dues-et-brief.json`: "every morning, the tasks due and the brief" with n8n's
  built-in **MCP Client** nodes (get_status, get_tasks_due, start_job, get_brief, finish_job) on
  `https://mcp.kom360.com`, plus a disabled **MCP Client Tool** plugged into an agent node (add a
  model to use it). No key inside: after import, select a **Bearer Auth** credential whose token is
  your `k360_…` instance key.
- `captures/`: the workflow in the n8n 2.49.6 editor, and its successful run against a local Kom360
  API with fictitious data.
