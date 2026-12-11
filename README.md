# n8n-nodes-kom360

This is an n8n community node package. It lets you use [Kom360](https://kom360.com) in your n8n workflows.

Kom360 is a community management copilot: your AI prepares, Kom360 enforces your rules (daily caps, time windows, exclusions, post approval), and a person approves. An n8n workflow talks to Kom360 like any AI, with the key of a Kom360 **AI instance** and within that key's rights.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/sustainable-use-license/) workflow platform.

[Installation](#installation) · [Credentials](#credentials) · [Operations](#operations) · [Trigger](#trigger) · [Example](#example) · [Compatibility](#compatibility) · [Not available yet](#not-available-yet) · [Resources](#resources)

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
   - **Read**: every operation and the trigger of this package;
   - **Posts**: needed for **Post > Create**;
   - **Everyday gestures** and **Administration** are not used by this package.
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

## Trigger

**Kom360 Trigger** polls Kom360 (set the interval in **Poll Times**) and emits each item once:

| Event | What is emitted | Deduplication key |
|---|---|---|
| New Task Due | a task occurrence in state `due` or `late` | task id + occurrence `due_at` |
| Post Approved | `{ post, variant }` for each variant in state `approved` | variant id + `approved_at` |

The node remembers what it emitted (n8n static data, entries forgotten after 7 days without being seen). A manual test run shows what is there now without marking it as seen.

## Example

Every morning, list the tasks due and post them to your team chat:

1. **Schedule Trigger**: Monday to Friday, 8:00.
2. **Kom360**: Task > Get Due.
3. **Kom360**: Post > Get Many, Status `proposed` and `revised` (posts waiting for approval).
4. Your chat node.

To give the agent loop to an n8n agent (start a job, read the brief, reserve and record gestures, record publications), use n8n's built-in **MCP Client Tool** node with:

- **Endpoint**: `https://mcp.kom360.com`
- **Server Transport**: HTTP Streamable
- **Authentication**: Bearer Auth, token = your `k360_…` key

## Compatibility

Tested with n8n 2.49.6 (self-hosted, Docker), Node.js 22. Built with `@n8n/node-cli` 0.58.7 and `n8n-workflow` 2.49.4. No runtime dependency.

## Not available yet

The agent loop (start a job, read the brief, reserve a gesture, record a gesture, list the publications due, record a publication) is only offered by the Kom360 MCP server today. n8n's community node rules do not allow a package to call an MCP server, so these operations will come to this package when Kom360 opens them on its REST API. Until then, use the **MCP Client Tool** or **MCP Client** node shown above.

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
