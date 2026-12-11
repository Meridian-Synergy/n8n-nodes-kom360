# n8n-nodes-kom360

This is an n8n community node package. It lets you use [Kom360](https://kom360.com) in your n8n workflows.

Kom360 is a community management copilot: your AI prepares, Kom360 enforces your rules (daily caps, time windows, exclusions, post approval), and a person approves. An n8n workflow talks to Kom360 like any AI, with the key of a Kom360 **AI instance** and within that key's rights.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow platform.

[Installation](#installation) · [Credentials](#credentials) · [Operations](#operations) · [Agent loop](#agent-loop) · [Trigger](#trigger) · [Example](#example) · [Compatibility](#compatibility) · [Resources](#resources)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation. The package name is `n8n-nodes-kom360`.

For a self-hosted n8n in Docker without the community nodes UI, install it by hand ([manual install](https://docs.n8n.io/integrations/community-nodes/installation/manual-install/)):

```sh
docker exec -it n8n sh
mkdir -p ~/.n8n/nodes && cd ~/.n8n/nodes
npm i n8n-nodes-kom360
# then restart n8n
```

## Credentials

Credential type: **Kom360 API**.

1. In the Kom360 App, an owner opens **AI instances > New AI instance**, picks **n8n** in **Agents**, and chooses the **Key rights**:
   - **Read**: the Organisation, Social Account, Task, Post (read) and Journal operations, the **Agent Loop > Get Status** operation, and the **New Task Due** and **Post Approved** trigger events;
   - **Everyday gestures**: the agent loop (start a job, brief, reserve and record gestures, finish, tasks due for the instance);
   - **Posts**: **Post > Create**, **Agent Loop > Get Publications Due** and **Record Publication**, and the **Publication Due** trigger event;
   - **Administration** is not used by this package.
2. **Create the instance and its key**, then **Copy the key**. It starts with `k360_` and is shown only once.
3. In n8n, create a **Kom360 API** credential:
   - **Instance Key**: the `k360_…` key;
   - **Base URL**: `https://api.kom360.com` (default).

The credential test reads `GET /v1/organisations`, so the key needs the **Read** right. A revoked or unknown key fails the test with `Unauthorized`.

## Operations

Every call goes to the Kom360 REST API (`/v1`). A key opens exactly one organisation: the node finds it by itself.

| Resource | Operation | Kom360 route | Key right |
|---|---|---|---|
| Organisation | Get | `GET /v1/organisations` | read |
| Social Account | Get Many | `GET …/social-accounts` | read |
| Task | Get Due | `GET …/tasks/occurrences`, occurrences in state `due` or `late` | read |
| Task | Get Many | `GET …/tasks` (filters: status, type, account) | read |
| Task | Get Occurrences | `GET …/tasks/occurrences?from=&to=` (93 days at most) | read |
| Post | Create | `POST …/posts` (one variant per social account) | posts |
| Post | Get | `GET …/posts/{postId}` | read |
| Post | Get Many | `GET …/posts` (filters: status, account, network, from, to, search) | read |
| Journal | Get Gestures | `GET …/actions` | read |
| Journal | Get Jobs | `GET …/jobs` | read |

- **Pagination**: list operations have **Return All** and **Limit**; the node walks `limit`/`offset` pages of 500 until `total`.
- **Idempotency**: Kom360 requires an `Idempotency-Key` header on every write. **Post > Create** sends one derived from the execution, the node and the item (a retry of the same execution replays the same answer instead of creating a second post), or the value you set in **Idempotency Key**.
- **Errors**: Kom360 answers `{ "error": { "code", "message", "details" } }`. The node shows `code: message` (for example `key.right_missing: …`), with the HTTP status and the details. A missing key right is a 403; another customer's resource is a 404.
- **Rate limit**: 120 calls per minute per key (REST and MCP together); beyond that Kom360 answers 429 with `Retry-After`.
- A post created with a key is `proposed`: a person (or an approver AI instance) approves it in Kom360.

## Agent loop

Resource **Agent Loop**: what an AI agent does through the Kom360 MCP server, over the REST API (`/v1/agent`), so no MCP client is needed. Each operation is one MCP tool, with the same input, the same key right and the same answer.

| Operation | Kom360 route | MCP tool | Key right |
|---|---|---|---|
| Get Guide | `GET /v1/agent/onboarding` | `get_onboarding` | none |
| Declare Instance | `PUT /v1/agent/instance` | `declare_instance` | none |
| Get Status | `GET /v1/agent/status` | `get_status` | read |
| Get Tasks Due | `GET /v1/agent/tasks-due` | `get_tasks_due` | gestures |
| Start Job | `POST /v1/agent/jobs` | `start_job` | gestures |
| Get Brief | `GET /v1/agent/jobs/{jobId}/brief` | `get_brief` | gestures |
| Reserve Gesture | `POST /v1/agent/jobs/{jobId}/reservations` | `reserve_action` | gestures |
| Record Gesture | `POST /v1/agent/actions` | `record_action` | gestures |
| Finish Job | `POST /v1/agent/jobs/{jobId}/finish` | `finish_job` | gestures |
| Get Publications Due | `GET /v1/agent/publications-due` | `get_publications_due` | posts |
| Record Publication | `POST /v1/agent/variants/{variantId}/publication` | `record_publication` | posts |
| Report Incident | `POST /v1/agent/incidents` | `report_incident` | none |

- **Reasoned refusals are a normal outcome.** When Kom360 says no (daily cap reached, outside the time window, waiting for a person in assisted mode, gesture already done), the node returns HTTP 200 data `{ "granted": false, "refused": true, "code", "message", ... }` instead of failing. Branch on `refused` with an **If** node. A call fault (unknown job, expired token, invalid input) is an error.
- **Never act without a token**: do the gesture only when **Reserve Gesture** returns `granted: true`, then **Record Gesture** with its `token`.
- The other MCP tools (revisions, previews, proposals, review) are open on the REST API too (`/v1/agent/...`, see the API reference); use the **HTTP Request** node with the **Kom360 API** credential until they come to this package.

## Trigger

**Kom360 Trigger** polls Kom360 (set the interval in **Poll Times**) and emits each item once:

| Event | What is emitted | Deduplication key |
|---|---|---|
| New Task Due | a task occurrence in state `due` or `late` | task id + occurrence `due_at` |
| Post Approved | `{ post, variant }` for each variant in state `approved` | variant id + `approved_at` |
| Publication Due | each item of the `due` list of **Get Publications Due** (key right **posts**) | variant id + `scheduled_at` |

The node remembers what it emitted (n8n static data, entries forgotten after 7 days without being seen). A manual test run shows what is there now without marking it as seen.

## Example

Every morning, list the tasks due and post them to your team chat:

1. **Schedule Trigger**: Monday to Friday, 8:00.
2. **Kom360**: Task > Get Due.
3. **Kom360**: Post > Get Many, Status `proposed` and `revised` (posts waiting for approval).
4. Your chat node.

Publish what is due, with the agent loop:

1. **Kom360 Trigger**: Publication Due.
2. Your publishing step (or a person, notified by your chat node).
3. **Kom360**: Agent Loop > Record Publication, **Variant ID** `{{ $json.variant_id }}`, Status `published`, **URL** of the post.

An AI agent node can also use n8n's built-in **MCP Client Tool** on `https://mcp.kom360.com` (Bearer Auth, token = your `k360_…` key): same tools, same rules.

## Compatibility

Tested with n8n 2.49.6 (self-hosted, Docker), Node.js 22, against a Kom360 API with the agent loop on REST (`/v1/agent`). Built with `@n8n/node-cli` 0.58.7 and `n8n-workflow` 2.49.4. No runtime dependency.

## Development

```sh
npm ci
npm run build
npm test      # unit tests on the built code
npm run lint  # n8n community node linter
```

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Kom360 API reference](https://api.kom360.com/docs)

## License

[MIT](LICENSE.md)

## Contributing

Bug fixes and improvements are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md).
