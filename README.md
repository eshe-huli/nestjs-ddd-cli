# NestJS DDD CLI

**An opinionated CLI for pragmatic Domain-Driven Design with NestJS**

Stop writing boilerplate. Start building business logic.

Generate production-ready, security-hardened NestJS code following proven DDD/CQRS patterns with consistent structure and immutable architecture principles.

## Working on an existing service?

| What you want to know | Start here |
| --- | --- |
| Which files would move to layout 4? | [`ddd migrate`](#migrate-an-existing-service) |
| Which routes and dependencies could a change affect? | [`ddd impact OrdersService.submit`](#explore-the-impact-of-a-change) |
| What would the generator add to my module? | `ddd g service Pricing -m orders --dry-run` |
| How do I create a database migration? | `ddd migration --help` |

Use the version pinned in the service when available. For a package with
`"scripts": { "ddd": "ddd" }`, run `bun run ddd migrate`,
`npm run ddd -- migrate` or `pnpm run ddd migrate` with its package manager.
The examples below use the shorter `ddd` spelling.

## Layout 4

- **One home per concept.** Each module has four rings (`domain`,
  `application`, `infrastructure`, `transport`) and one door: `contracts/` plus
  `index.ts`. Value objects, aggregates, ports and events live in `domain/`,
  never next to a command.
- **Kernel, platform, connectors.** `src/shared` holds the dependency-free
  kernel, `src/platform/<capability>` the plumbing (config, database, auth,
  HTTP, events), `src/connectors/<system>` the protocol of each outside system.
- **Outside systems behind ports.** `ddd g port` writes the domain port;
  `ddd provider` writes the connector once and one adapter per module.
- **Commands, handlers and use cases.** One command per use case, each handler
  in its own file; queries never write. Every state change emits a named event.
- **Identifiers chosen by role.** UUIDv7 for stored identities, UUIDv4 for
  public IDs and correlation IDs, UUIDv5 for operation keys.
- **Every template can be overridden** from `.ddd/templates`, laid out like the
  generated service.
- **Upgrading.** Run `ddd migrate` to preview a 3.x layout conversion.
  TypeORM is the supported persistence generator in version 4. Keep Prisma
  and MikroORM projects on version 3.

## Installation

```bash
npm install -g nestjs-ddd-cli
```

## Quick Start

```bash
# A new service (add --package-manager bun to run it on Bun), then its first aggregate
ddd init my-service
cd my-service
ddd scaffold Invoice -m billing --fields "amount:money status:enum:open,paid tenantId:uuid:serverOwned"
npm run migration:run    # DATABASE_URL comes from .env
npm run start:dev        # the API description is at /docs outside production

# An outside system behind a domain port
ddd g port PaymentGateway -m billing
ddd provider acme-pay -m billing --port PaymentGateway

# Verify access tokens from your OIDC issuer
ddd recipe oidc-resource-server
```

## Migrate an existing service

Run from the Nest application root or pass `--path apps/api`. The first command
previews source changes in memory. No database connection, installation or
project scripts are needed.

```bash
ddd migrate                 # preview moves, edits and warnings
ddd migrate --full          # inspect every affected path
```

If there are changes, the preview prints a plan ID. To apply exactly that
preview, copy the ID into the command below and keep the same options.

```bash
plan_id='paste the preview ID here'
ddd migrate --apply --expect "$plan_id"
git status --short          # includes newly created files
ddd migrate                 # a completed conversion has zero edits
ddd impact diff --since HEAD
```

Use `ddd migrate --json` to read `planId`, `changes`, `issues` and `errors`
from a script. If the source or plan changes, preview again. Using
`--apply` alone applies the plan computed at the time of the command.
The CLI moves recognized roles, follows callers and
imports through TypeScript resolution, updates exact build references and
extracts registrations where it can preserve their order. It keeps customized
providers and reports ambiguous wiring, scripts, assets and globs for review.
A conflict prevents the whole write. Use a clean branch and review the diff.

In a monorepo, the selected project is the read and write boundary. A mapping
to a sibling package is reported separately from a missing local file. When a
file moves, the CLI can adjust the leading `../` segments to preserve a relative
path into that package. It never opens the external target. Check the result in
the workspace. The summary groups recurring warnings, and `--full` or `--json`
lists every location.

- Choose a nonstandard root with `--modules src/features`.
- Bring an existing feature in from outside that root with
  `--adopt src/orders=orders`. Repeat for additional features.
- If a filename has two possible roles, pass `--map moves.json`. Map paths
  from the project root within the same module. Use the same map on preview
  and apply.

```json
{
  "src/modules/orders/application/domain/window.ts": "src/modules/orders/domain/policies/window.policy.ts"
}
```

A conversion defaults to `"foundation": "project"` in `.dddrc.json`. Subsequent
generators preserve the application's kernel, database, authentication and
platform wiring. Projects without the stock kernel get typed, unimplemented
item skeletons. Commands and queries require CQRS. For a nested application,
the CLI looks for dependencies in the nearest package manifest and hoisted
modules. If a Nest registration method already spreads a registry, the
generator updates that registry once. Conflicting dynamic registrations stop
generation before any files are written.

Existing managed projects keep their default. Choose `--foundation managed` to opt into automatic
foundation generation. The explicit `ddd shared` command still writes the
managed foundation. Use `ddd migration` for database migrations.

## Explore the impact of a change

Start with the name you know. A symbol shows its callers, entry points, direct
dependencies and reachable effects. Use `find` to disambiguate an identifier.
Quote routes containing spaces.

```bash
ddd impact find submit
ddd impact OrdersService.submit
ddd impact used-by table:orders
ddd impact needs 'POST /orders' --depth 3
ddd impact path 'POST /orders' table:orders
ddd impact sequence 'POST /orders' --output submit.mmd
ddd impact open OrdersService.submit --output orders.html
ddd impact diff --since HEAD
ddd impact tests --since main
```

Open the exported HTML file in a browser. Select a node to follow its links,
then use Back to return to the previous selection. The explorer works offline.
Without `--output`, `ddd impact open` writes `ddd-impact.html` in the current
directory. Export a complete graph with
`ddd impact graph --service orders --json -o orders.json`. Graphs include
source paths, route names and implementation details. Treat them as source
code. Combine service snapshots and query the result locally.

```bash
ddd impact merge orders.json stock.json -o services.json
ddd impact used-by topic:stock.reserved --input services.json
ddd impact graph --input services.json --level service -o services.svg
ddd impact diff --before orders.json --service orders
```

Use `--level function|class|module|service` for presentation and `--format`
for text, JSON, Mermaid, DOT, PlantUML, SVG or HTML. Graph JSON preserves the
original functions and edges. A file export refuses to overwrite existing work.

**Interpretation.** A static path describes a possible execution. Follow the
evidence on each link. Direct calls and resolved injection bindings carry
different evidence from inferred effects, ambiguous providers and service
matches. A provider factory such as `useFactory: (db) => new OrderStore(db)`
can be followed to the class definition. A factory that chooses between
implementations at runtime remains unresolved. Dynamic SQL, runtime tokens
and framework behavior may also be unresolved.
Imports contribute to test discovery without counting as calls. Use
`ddd impact tests` and `ddd impact unused` as suggestions only.

**Optional contracts.** Run `ddd impact init -o src/impact.contracts.ts` to
generate local decorators with no runtime CLI dependency. Annotate a method
or class. `@Needs` describes direct ports. `@Reaches` bounds external effects
including those reached through adapters.

```ts
@Needs(ORDER_STORE, CLOCK)
@Reaches(table('orders'), topic('orders.submitted'), clock())
async submit(order: Order) {
  await this.store.save(order, this.clock.now());
}
```

Run `ddd impact check` to review findings. An empty declaration allows
nothing in that category. Missing declarations count as uncovered. For an
explicit module boundary, add `"impact": {"limits": {"orders": ["table:orders",
"topic:orders.submitted", "clock"]}}` to `.dddrc.json`. Only
`ddd impact check --strict` returns failure for definite violations.

**Observed calls.** Use `ddd impact trace calls.json` to compare local OTLP
JSON or an ordered list of calls against the graph. Give separate executions
distinct trace IDs. Use exact node IDs or unique names.

```json
[{"from":"OrdersController.submit","to":"OrdersService.submit","trace":"example"}]
```

`ddd impact sequence --observed calls.json` renders the recorded sequence.
Unknown labels remain separate from unexpected and out-of-order calls.
Parallel, conditional and asynchronous branches can admit multiple orders.
The comparison covers the supplied spans only.

## OAuth2 token introspection

Generate a bounded RFC7662 client and an owning Nest module:

```sh
ddd recipe oauth2-token-introspection --path <service> --dry-run
ddd recipe oauth2-token-introspection --path <service>
```

The client rechecks the provider on every call and returns immutable evidence.
The consuming service supplies principal/session/permission policy. HTTPS is the
default; verified private HTTP requires explicit opt-in. See the
[generated operator guide](src/templates/recipes/oauth2-token-introspection/README.md.hbs)
for async registration, limits, failure handling and provider compatibility.

## Framework-independent bounded JSON transport

```sh
ddd recipe bounded-json-http --path <application> --dry-run
ddd recipe bounded-json-http --path <application>
```

Emit the same fixed-origin HTTP client without a Nest module or dependencies.
The consumer owns its server-only wrapper, exact response validation and domain
admission. GET, form POST and JSON POST/PATCH/PUT have bounded responses and
deadlines, with no redirects or retries. See the
[generated guide](src/templates/recipes/bounded-json-http/README.md.hbs).

## Confidential OIDC BFF sessions

```sh
ddd recipe oidc-bff-session --path <app> --dry-run
ddd recipe oidc-bff-session --path <app>
```

This emits provider-neutral verified authorization-code/S256 transport, opaque
Lua sessions and durable token-retirement leases. Exact issuer/endpoints,
credentials, cookie/routes, domain admission and worker scheduling remain the
consumer's responsibility. Runtime dependencies and storage custody controls
are explicit in the [generated guide](src/templates/recipes/oidc-bff-session/README.md.hbs).
The recipe never installs dependencies or rewrites application configuration.

## Commands

### Core Commands

| Command | Description |
|---------|-------------|
| `ddd init <name>` | Create a service from the CLI's own templates: strict TypeScript, Nest 12, TypeORM, the kernel and platform, migrations, health probes. No global Nest CLI; `--package-manager bun` runs it on Bun; `--nest-major 11` selects the previous compatibility profile |
| `ddd scaffold <entity> -m <module>` | One aggregate end to end: domain, application, persistence, read side and HTTP transport |
| `ddd generate <type> <name> -m <module>` | One item in its place: `module`, `entity`, `controller`, `usecase`, `command`, `query`, `event`, `service`, `dto`, `value-object`, `port`, `all` |
| `ddd provider <name> -m <module> --port <port>` | Connect a module to an outside system: the connector in `src/connectors/<name>` once, the adapter and mapper in the module |
| `ddd recipe [name]` | Apply a platform pattern (sign-in, outbox, caching and more) |
| `ddd shared` | Write or update the shared kernel and platform. Generators run this step automatically on managed foundations. Files you never changed are upgraded; a file you changed is kept, and its new version goes to `.ddd/upgrade/` to merge |

```bash
ddd generate dto CreateProduct -m inventory --kind request
```

Names are given once: `ddd g query GetPaymentQuery` and `ddd g query GetPayment`
both write `GetPaymentQuery` and `GetPaymentHandler`.

The default `ddd init` targets Nest 12. Use `ddd init <name> --nest-major 11`
when a consumer must remain on the previous major. Both npm and Bun are covered
by the packed consumer CI matrix against disposable PostgreSQL; this does not
automatically migrate any existing application.

#### Runtime and dependency compatibility

| Component | Supported or verified runtime |
|-----------|-------------------------------|
| CLI executable | Node 18+; CLI CI covers Node 18, 20, 22 and 24 |
| Generated npm application | Node 22.13+ in the 22.x line or Node 24.11+; consumer CI runs Node 24 |
| Generated Bun application | Bun 1.4.0 is the verified baseline; earlier Bun versions are not qualified by this matrix |
| Generated module format | TypeScript NodeNext resolution, CommonJS output by default; native ESM conversion is separate |

Generated manifests use major-bounded compatible dependency ranges. For a
reproducible service release, commit the package-manager lockfile and use its
frozen install command (`npm ci` or `bun install --frozen-lockfile`). For an
existing service upgrade pilot, pin the exact resolved Nest core and adapter
versions, resolve CQRS, Swagger and TypeORM against their own peer requirements,
and retain the lockfile through staging and promotion. Do not substitute a
companion package's version with the core version. The CLI does not change an
existing service's runtime, adapter or module format when scaffolding.

The consumer matrix runs the packaged CLI, creates each supported profile,
scaffolds an aggregate, installs dependencies, typechecks, migrates a disposable
PostgreSQL database, boots the service and checks its HTTP health, readiness and
OpenAPI. To run all four profiles locally after `npm ci && npm run build`, use
`node tests/integration/generated-consumer-matrix.mjs 12 bun` (repeat for
11 and 12 with npm and Bun) with
`DDD_COMPAT_DATABASE_URL` pointing to your disposable loopback `ddd_compat`
database; never use an existing application database. The `--compile-only`
option skips database migration and boot, so it is not full qualification.

### Monorepo workspace

`ddd monorepo init <name> --package-manager npm` generates a Node-based Nest 12
workspace using the same supported dependency ranges as `ddd init`. Use Node
22.13+ in the 22.x line or Node 24.11+; the generated `.nvmrc` selects Node 24.
Run `npm install`, `npm run build`, then `npm run start:prod --workspace @apps/api`.
The generated sample has `/health` for a local startup check. `monorepo add`
creates new Nest 12 apps in a current generated workspace; it does not migrate
existing Nest 10/11 applications. The CLI detects pnpm's workspace protocol from
the root manifest; npm and classic Yarn use the matching local package version.
The generated root declares its package manager (npm 11.21.3, Yarn 1.22.22, or
pnpm 10.34.11) and Turbo 2.11.18, with a matching `tasks` configuration.

### Enterprise Commands

| Command | Description |
|---------|-------------|
| `ddd security` | Local roles for the permission guard, field encryption, OWASP middleware, JWT verification |
| `ddd resilience` | Resilience patterns (circuit breaker, retry, timeout, fallback, bulkhead) |
| `ddd tracing` | OpenTelemetry distributed tracing |
| `ddd feature-flags` | Feature flags with A/B testing support |
| `ddd caching` | Multi-layer caching strategies |
| `ddd db-optimize` | DataLoader, query analyzer, connection pooling |
| `ddd seeding` | Seed runner with fixture factories |
| `ddd metrics` | Prometheus metrics with Grafana dashboard |
| `ddd graphql-subscriptions -m <module>` | GraphQL subscriptions for a module's events, each gated by a permission; Redis pub/sub across replicas |

### Utility Commands

| Command | Description |
|---------|-------------|
| `ddd deploy` | Dockerfile (Node or Bun), docker-compose with PostgreSQL and a migration step, GitHub or GitLab CI, Kubernetes manifests (`--kubernetes`) |
| `ddd deploy-migrations` | A migration runner and an Argo PreSync Job pinned to an image digest |
| `ddd migrate` | Preview a source layout conversion and apply it with `--apply` |
| `ddd impact [subject]` | Find callers, dependencies, effects and affected tests |
| `ddd doctor` | Check the project's health and DDD structure |
| `ddd update` | Update CLI to latest version |
| `ddd update-deps` | Update project dependencies |

The generated service answers `GET /health` (the process serves requests) and
`GET /health/ready` (it can also reach its database), outside authentication
and the API description.

## Field-Aware Generation

Generate complete typed entities, DTOs, and migrations:

```bash
ddd scaffold Product -m inventory --fields "name:string price:money:optional sku:string:unique"
```

**Field Format:** `name:type:modifier1:modifier2`

| Types | Modifiers |
|-------|-----------|
| `string`, `text` | `optional` |
| `int`/`integer`/`number`, `float`/`double`, `decimal` | `unique` |
| `money` (a `Money` value object: exact minor units and currency) | `serverOwned` (`internal` alias) |
| `boolean`/`bool` | `relation` (to-one only, stored as the other aggregate's ID) |
| `date`, `datetime`/`timestamp` | `ManyToOne`, `OneToOne` |
| `uuid`, `json`, `enum:a,b,c`, `<type>[]` | |

Use `money` for financial values. The aggregate holds a `Money` value object,
the table stores `<field>_minor_units` (bigint) and `<field>_currency` (char 3),
and requests and responses carry `{ "amount": "19.99", "currency": "USD" }`: the
amount is exact decimal text, never a JSON number.
`decimal` fields are exact decimal strings in TypeScript and `numeric` in the
database. Neither ever passes through a JavaScript float.

Use `serverOwned` for fields populated from trusted application context rather than
the request body:

```bash
ddd scaffold Invoice -m billing \
  --fields "amount:money tenantId:uuid:serverOwned bookId:uuid:serverOwned"
```

Server-owned fields stay in the aggregate, persistence and responses, but the
command's fields type omits them and no request DTO accepts them. The use case
sets them from the execution context (`tenantId` from the verified caller) and
fails closed when the context lacks them.

For an aggregate with no generic deletion capability:

```bash
ddd scaffold LedgerEntry -m ledger --fields "amount:money" --no-delete
# Equivalent project-wide default: features.delete = false in .dddrc.json
```

**References to other aggregates:** an aggregate holds another aggregate's ID,
never the object. Name the field for what it stores:

```bash
ddd scaffold Order -m orders --fields "customerId:uuid total:money"
```

`customer:relation:Customer:ManyToOne` is accepted and stored the same way, as a
UUID. A to-many relation is refused: model it as its own aggregate that
references this one.

## Security Features

The CLI generates security-hardened code following OWASP Top 10:

### Generated Security Patterns

```bash
ddd security
```

Creates:
- **Encryption Service** - AES-256-GCM with PBKDF2 (600,000 iterations)
- **RBAC/ABAC Service** - Local roles plugged into the platform's permission guard (`RbacPermissionCheckerAdapter`)
- **OWASP Middleware** - XSS, SQL injection, path traversal prevention
- **JWT Security** - Signature verification (HS, RS, PS, ES), algorithm confusion prevention, claim validation
- **CORS Configuration** - Strict origin validation
- **Cookie Security** - HttpOnly, Secure, SameSite flags
- **Security Headers** - CSP, HSTS, X-Frame-Options, Permissions-Policy
- **Input Sanitizer** - HTML, shell, filename, URL sanitization

### Built-in Protections

- Path traversal prevention in all file operations
- Input validation with MaxLength on all string fields
- Sensitive data masking in logs (credit cards, SSN, tokens)
- Secure error handling (hides internals in production)
- Brute force detection with IP blocking
- CSRF token validation

## Recipes

```bash
# List available recipes
ddd recipe

# Apply with dependency installation
ddd recipe oidc-resource-server --install-deps
ddd recipe event-backbone --install-deps
ddd recipe oidc-dashboard --install-deps
ddd recipe platform-service-access-request-context
ddd recipe external-projection-worker --migration-timestamp 1790000000000 --install-deps
ddd recipe jest-cjs-compat --path /path/to/service --dry-run
```

| Recipe | Description |
|--------|-------------|
| `oidc-resource-server` | Verify OIDC access tokens and bind the caller into the platform's `AuthModule` |
| `platform-parc-authorization` | Decide each route's permission with PARC through `src/connectors/parc` |
| `event-backbone` | Postgres event store/outbox source of truth with Pulsar transport |
| `webhooks` | Outgoing webhooks: an outbox in the use case's transaction, Standard Webhooks signatures, timed retries, private-address guard |
| `message-queue` | RabbitMQ: confirmed publishes, `@Subscribe` consumers, timed retries and dead-letter queues, reconnects on its own |
| `elasticsearch` | Elasticsearch 9: per-index field allowlists, tenant scope, bulk indexing, autocomplete; runs on Node and Bun |
| `file-upload` | Uploads behind a storage port: local disk or S3-compatible (MinIO, Garage, R2), safe keys, content checks |
| `notifications` | Notification outbox: typed templates, sent once per operation key, retries, SMTP e-mail; SMS and push as channel adapters |
| `business-reference-identifiers` | Human-readable sidecar references beside canonical IDs |
| `platform-service-runtime` | Service manifest, capabilities, actions, events, dependencies, and health contract |
| `platform-service-access-request-context` | Fail-closed Service Access lease introspection before route-specific PARC authorization |
| `banklink-connector-contract` | BankLink NestJS control-plane and Go sidecar connector boundary contract |
| `oidc-dashboard` | OIDC broker integration for internal dashboards and admin APIs |
| `external-projection-worker` | Postgres-backed external projection intents with atomic enqueue, canonical idempotency, fenced leases, and bounded retry outcomes |
| `jest-cjs-compat` | Node/Jest-only CommonJS transformation of ESM Nest configuration; production TypeScript and dependency versions stay intact |
| `bounded-json-http` | Fixed-origin GET/form/JSON transport without framework dependencies or domain admission policy |

`pagination`, `soft-delete`, `joi-env`, `health` and `service-foundation` are
part of the kernel and platform; `audit-log`, `caching`, `filtering`,
`rate-limiting`, `api-versioning`, `test-factories` and `event-sourcing` are
the `ddd` commands of the same name (one implementation per concept);
`auth-jwt` and `oauth2` give way to the identity provider (`oidc-resource-server`,
`oidc-bff-session`), and `multi-tenancy` to the verified tenant in the execution
context. `ddd recipe <name>` says where each one lives.

## Generated Structure

```
src/
├── shared/                         # kernel: no framework, no I/O
│   ├── domain/                     # base aggregate, value objects, errors, vocabularies
│   └── application/                # execution context, ports, pagination
├── platform/                       # plumbing, one Nest module per capability
│   ├── config/                     # settings validated at boot
│   ├── database/                   # TypeORM, unit of work
│   ├── auth/                       # caller, permission guard (deny by default)
│   ├── http/                       # filters, interceptors, shared DTOs
│   └── event-backbone/             # event bus port and its adapter
├── connectors/
│   └── [system]/                   # one outside system: client, config, signer, payloads
├── modules/
│   └── [module]/
│       ├── [module].module.ts
│       ├── contracts/              # what other modules may import
│       ├── domain/
│       │   ├── aggregates/         # [name].aggregate.ts
│       │   ├── value-objects/
│       │   ├── events/
│       │   ├── errors/
│       │   ├── ports/              # repositories and outside systems
│       │   ├── services/           # rules spanning aggregates
│       │   └── vocabularies/
│       ├── application/
│       │   ├── commands/           # [name].command.ts + [name].handler.ts
│       │   ├── use-cases/
│       │   ├── queries/            # [name].query.ts + [name].handler.ts
│       │   ├── read-models/
│       │   └── ports/              # readers
│       ├── infrastructure/
│       │   ├── persistence/        # orm-entities, mappers, repositories, readers
│       │   └── providers/[system]/ # adapter + mapper per outside system
│       └── transport/
│           └── http/               # controllers, dto/{requests,responses}, mappers
└── migrations/
test/
├── integration/  e2e/  contracts/
└── fixtures/  fakes/  support/
```

Modules import each other only through `@modules/<module>/contracts`. Aliases:
`@modules/*`, `@shared/*`, `@platform/*`, `@connectors/*`.

## Configuration

Create `.dddrc.json` in your project root:

```json
{
  "$schema": "https://unpkg.com/nestjs-ddd-cli/ddd.schema.json",
  "layout": 4,
  "orm": "typeorm",
  "database": "postgres",
  "features": {
    "swagger": true,
    "delete": true,
    "softDelete": true,
    "timestamps": true
  },
  "paths": {
    "modules": "src/modules",
    "migrations": "src/migrations",
    "shared": "src/shared",
    "platform": "src/platform",
    "connectors": "src/connectors"
  },
  "templates": {
    "custom": ".ddd/templates"
  }
}
```

`features.delete` controls whether aggregate scaffolds emit the DELETE route,
the delete command, handler and use case, and the repository's delete method. It
defaults to `true`. Set it to `false`, or pass `--no-delete` to `ddd scaffold` or
`ddd generate all`, for an aggregate that is never deleted. This does not remove
files generated earlier.

`features.softDelete` (default `true`) keeps deleted rows: a `deleted_at`
column that every repository and reader read filters on. When it is `false`,
none of the generated code references `deletedAt`/`deleted_at` and delete
removes the row.

### Template overrides

Every file the CLI writes comes from a template in
[`src/templates`](src/templates), laid out like the generated service. To change
one, copy it to the same relative path under `.ddd/templates` (or
`templates.custom`); the CLI uses your copy for every later generation.

## Real-World Examples

### E-commerce with Security

```bash
ddd init ecommerce-api
cd ecommerce-api

# Core security
ddd security
ddd recipe oidc-resource-server --install-deps

# Domain modules
ddd scaffold Product -m inventory --fields "name:string price:money sku:string:unique stock:int"
ddd scaffold Order -m orders --fields "total:money status:enum:pending,paid,shipped customerId:uuid"
ddd scaffold Customer -m customers --fields "email:string:unique name:string"

# Enterprise features
ddd resilience
ddd tracing
ddd caching
```

### Microservice with Observability

```bash
ddd init payment-service
cd payment-service

# Infrastructure
ddd security
ddd tracing
ddd metrics

# Domain
ddd scaffold Transaction -m payments --fields "amount:money status:enum:pending,completed,failed"
ddd resilience
```

### GraphQL API with Real-time

```bash
ddd init realtime-api
cd realtime-api

ddd scaffold Message -m chat --fields "content:text senderId:uuid roomId:uuid"
ddd graphql-subscriptions -m chat
ddd caching
```

## AI Integration

The CLI generates `CLAUDE.md` and `docs/conventions.md` for AI assistants and
new developers: the folder tree, generate-first commands, the rule IDs, the
name of every file and class, identifiers by role, and template overrides.

## API Conventions

All generated APIs follow RESTful conventions. Every route names its
permission (`<module>.create`, `.view`, `.update`, `.delete`); the platform
denies every request until a permission checker is bound (for example
`ddd recipe platform-parc-authorization`).

| Method | Path | Description |
|--------|------|-------------|
| GET | `/entities` | List with pagination |
| GET | `/entities/:id` | Get single entity |
| POST | `/entities` | Create new entity (201 with `{ "id": "..." }`) |
| PATCH | `/entities/:id` | Update entity (204) |
| DELETE | `/entities/:id` | Delete entity (204; soft by default, omitted with `--no-delete`) |

### Operation receipts

Every write route accepts an `Idempotency-Key` header (1 to 255 visible ASCII
characters; a UUID is a good choice). The first attempt records its answer in
`operation_receipts` in the same transaction as the change:

- a retry with the same key and request gets the first answer and changes nothing;
- the same key with a different request gets 422 `operations.key_reused`;
- a concurrent retry waits for the first attempt, then gets its answer;
- a failed attempt leaves no receipt, so its retry runs again.

Keys are scoped to the caller's tenant, principal and mode. Which fields make
an operation's key is decided in `application/operations/<command>.operation-key.ts`:
use business fields there when the operation has a natural key. Receipts are
deleted after `OPERATION_RECEIPT_RETENTION_DAYS` (default 30).

### Pagination

```
GET /entities?page=1&pageSize=20&sortBy=createdAt&sortDirection=DESC
```

`pageSize` defaults to 20 and is capped at 100; `sortBy` accepts only the
aggregate's sortable fields. Response:

```json
{
  "items": [...],
  "page": 1,
  "pageSize": 20,
  "total": 100
}
```

## Philosophy

### Security First
- OWASP Top 10 compliance built-in
- Secure defaults, not optional add-ons
- Production-ready from day one

### Immutable Architecture
- Each generated component remains unchanged after creation
- New requirements create new use cases, never modify existing ones
- Predictable structure enables instant developer onboarding

### Opinionated by Design
- Zero configuration fatigue - one way to do things
- Consistent naming across all projects
- Battle-tested patterns from enterprise applications

### CQRS Compliance
- Commands for writes, queries for reads
- Clear separation of concerns
- Testable by default

## Contributing

```bash
git clone https://github.com/eshe-huli/nestjs-ddd-cli
cd nestjs-ddd-cli
npm install
npm run build
npm link

# Test locally
ddd scaffold Test -m test-module --fields "name:string"

# External projection database proof (requires a disposable PostgreSQL URL)
EXTERNAL_PROJECTION_TEST_DATABASE_URL=postgres://... bun run test:external-projection-postgres
```

## License

MIT
