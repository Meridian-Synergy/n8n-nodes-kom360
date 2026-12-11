# Examples

- `mcp-client-taches-dues-et-brief.json`: "every morning, the tasks due and the brief" with n8n's
  built-in **MCP Client** nodes (get_status, get_tasks_due, start_job, get_brief, finish_job) on
  `https://mcp.kom360.com`, plus a disabled **MCP Client Tool** plugged into an agent node (add a
  model to use it). No key inside: after import, select a **Bearer Auth** credential whose token is
  your `k360_…` instance key.
- `captures/`: the workflow in the n8n 2.49.6 editor, and its successful run against a local Kom360
  API with fictitious data.
