# Starter — Fullstack monorepo

Nx monorepo template for small startup projects: **Next.js** (App Router + shadcn/ui), **NestJS**, **PostgreSQL + Prisma 7**, Docker, GitHub Actions CI, and ECS Fargate deploy examples.

## Stack

| Layer     | Tech                                               |
| --------- | -------------------------------------------------- |
| Monorepo  | Nx + pnpm                                          |
| Frontend  | Next.js 16, Tailwind 4, shadcn/ui                  |
| Backend   | NestJS 11                                          |
| Database  | PostgreSQL 16, Prisma ORM 7 (`@prisma/adapter-pg`) |
| Tests     | Jest (unit), Playwright (e2e)                      |
| Git hooks | Husky, lint-staged, commitlint                     |
| Deploy    | Docker → ECR → ECS Fargate                         |

## Prerequisites

- Node.js 22 (`nvm use`)
- pnpm 10
- Docker (for compose and image builds)
- AWS CLI (for ECS deploy)

## Quick start

```bash
pnpm install
pnpm configure             # interactive: pick Stripe / JazzCash / EasyPaisa + email / WhatsApp OTP
# or: pnpm configure -- --non-interactive --payments=stripe --otp=email
pnpm exec prisma generate
pnpm exec prisma migrate deploy
pnpm prisma:seed
```

`pnpm configure` writes `.env` (and refreshes `.env.example` docs). Secrets rules are under [Payments & OTP](#payments--otp). (Do not use `pnpm setup` — that is a built-in pnpm shell helper.)

### Local development (native)

```bash
# Terminal 1 — Postgres (or use docker compose up postgres -d)
docker compose up postgres -d

pnpm dev
```

- Web: http://localhost:3000
- API: http://localhost:3001
- Health: http://localhost:3001/health

### Local development (Docker)

```bash
docker compose up --build
```

## Prisma 7

Connection URLs live in [`prisma.config.ts`](prisma.config.ts) (not in `schema.prisma`). The NestJS app uses the **`@prisma/adapter-pg`** driver adapter:

```ts
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });
```

Generated client path: `apps/api/src/generated/prisma` (gitignored; run `pnpm prisma:generate` after clone).

| Command                | Description                         |
| ---------------------- | ----------------------------------- |
| `pnpm prisma:generate` | Regenerate Prisma Client            |
| `pnpm prisma:migrate`  | Apply migrations (`migrate deploy`) |
| `pnpm prisma:seed`     | Seed demo user                      |

## Scripts

| Script           | Description                                |
| ---------------- | ------------------------------------------ |
| `pnpm configure` | Configure payment providers + OTP channels |
| `pnpm dev`       | Serve web + api in parallel                |
| `pnpm lint`      | ESLint across projects                     |
| `pnpm typecheck` | TypeScript check (web, api, shared)        |
| `pnpm test`      | Unit tests                                 |
| `pnpm build`     | Production builds                          |
| `pnpm e2e`       | Playwright e2e (web)                       |

## Payments & OTP

Configurable via `PAYMENT_PROVIDERS` and `OTP_CHANNELS` (comma lists).

| Feature  | Options                           | Notes                                                  |
| -------- | --------------------------------- | ------------------------------------------------------ |
| Payments | `stripe`, `jazzcash`, `easypaisa` | Stripe charges USD. JazzCash and EasyPaisa charge PKR. |
| OTP      | `email`, `whatsapp`               | Email via Resend; WhatsApp via Twilio                  |

### Secrets (dev vs production)

Validated in `apps/api/src/config/env.schema.ts`:

- **`NODE_ENV=production`** — secrets are required for every enabled provider/channel (e.g. `RESEND_API_KEY` + `EMAIL_FROM` when email OTP is on).
- **`development` / `test`** — the API boots without those secrets so local/e2e can start. Email OTP without Resend is **logged** to the API console (not emailed). Payment/Twilio calls still need real keys when you exercise those paths.

Resend does not ship a public free key like Stripe’s well-known `sk_test_…`. Create a key in the [Resend dashboard](https://resend.com); `re_test_` keys capture mail in Resend’s test inbox without delivering.

**Watch-outs:** local “success” can hide missing credentials until production; staging should use `NODE_ENV=production` (or set secrets) if you want the same hard checks; never treat log-printed OTPs as safe outside a private machine.

API routes:

- `GET /features` — enabled providers/channels + feature flags
- `POST /auth/otp/request` / `POST /auth/otp/verify` — OTP signup/signin/forgot-password (JWT)
- `POST /auth/oauth/exchange` — Google/Apple → app JWT
- `GET /auth/me` / `POST /auth/logout` — session helpers
- `GET /auth/sessions` / `DELETE /auth/sessions/:id` — list and revoke the signed-in user’s sessions
- `GET /admin/users` — admin-only user list
- `POST /admin/users/:id/sessions/revoke` — admin kill switch for every session of one user
- `GET|POST /cart` … / `POST /cart/checkout` — cart → billing
- `POST /billing/checkout` — start checkout for an enabled provider
- `POST /billing/webhooks/stripe` — Stripe webhooks (raw body)
- `POST /billing/callbacks/jazzcash` / `easypaisa` — wallet return/IPN

Web: `/signin`, `/signup`, `/forgot-password`, `/settings` (password, 2FA, sessions), `/cart`, `/checkout`, `/admin`.

shadcn (from `apps/web`):

```bash
pnpm dlx shadcn@latest add label table tabs badge separator -c apps/web
```

Remaining product work is tracked in [`docs/backlog.md`](docs/backlog.md) (Jira import notes: [`docs/jira-import.md`](docs/jira-import.md)).

### Currencies

| Provider  | Charged currency |
| --------- | ---------------- |
| Stripe    | USD              |
| JazzCash  | PKR              |
| EasyPaisa | PKR              |

The API loads a USD-to-PKR reference rate from Frankfurter and exposes it on `GET /features`. `USD_TO_PKR_RATE` is the fallback, in PKR per 1 USD, when that feed is missing or stale. Production requires the fallback when JazzCash or EasyPaisa is enabled. Stripe checkout does not use the rate. Details are in [`docs/SS-19-currency-conversion.md`](docs/SS-19-currency-conversion.md).

The cart is quoted in the catalog currency first, including coupons and tax. `payableForProvider` converts that finished quote for the selected provider. Each of subtotal, discount, and tax is converted on its own, and the payable total is those converted parts. The shopper still sees each product line in the catalog currency.

### Wallet callbacks

JazzCash request and callback hashes follow the Payment Gateway Integration Guide for Merchants v4.2, section 14.2 (HMAC-SHA256). The sandbox form host shipped in `.env.example` is the guide’s sandbox URL.

EasyPaisa hash and callback fields are not verified. The official merchant guide is behind a merchant login, so this repo does not document an EasyPaisa algorithm, field list, or status map. Set `EASYPAISA_POST_URL` to the sandbox host from that guide before enabling EasyPaisa. No EasyPaisa URL is assumed here.

Real payments need a public HTTPS API. Point Stripe webhooks at `https://<api>/billing/webhooks/stripe`. Set `JAZZCASH_RETURN_URL` and `EASYPAISA_RETURN_URL` to `https://<api>/billing/callbacks/jazzcash` and `https://<api>/billing/callbacks/easypaisa`. Gateways cannot call `localhost`. `pnpm configure` fills those return URLs with the local API for development only. After a verified wallet return, the browser is sent to `FRONTEND_URL`: success on `/cart?checkout=success`, and failure or cancellation on `/cart?checkout=cancelled`.

## Project layout

```
apps/
  web/          Next.js frontend
  api/          NestJS API + Prisma
  web-e2e/      Playwright tests
libs/
  shared/       Shared types (e.g. HealthResponse)
docker/         Dockerfiles
infra/          ECS task definition examples
```

## Testing

```bash
pnpm test
pnpm typecheck
pnpm build
pnpm e2e        # headless; starts api+web (or compose when E2E_USE_COMPOSE=true)
pnpm e2e --ui   # Playwright UI mode
```

Playwright lives in `apps/web-e2e`. Headless runs wait on `webServer` (`/health` + web). UI mode skips Playwright `webServer` so a failed API boot does not blank the test list; Nx still starts api/web via `dependsOn` for `pnpm e2e --ui`. Prefer unique locators (`exact` / heading `level`) when names overlap (e.g. “Starter” vs “Starter Health”).

## CI/CD

- **CI** — [`.github/workflows/ci.yml`](.github/workflows/ci.yml): lint → typecheck → test → build → e2e
- **Deploy** — [`.github/workflows/deploy-ecs.yml`](.github/workflows/deploy-ecs.yml): build/push images, ECS rollout

See [`infra/README.md`](infra/README.md) for AWS setup and GitHub variables.

## AI agents (Cursor & Claude Code)

| Doc                                | Purpose                                                 |
| ---------------------------------- | ------------------------------------------------------- |
| [`AGENTS.md`](AGENTS.md)           | Instructions for agents — setup, commands, architecture |
| [`CLAUDE.md`](CLAUDE.md)           | Claude Code entry (points to `AGENTS.md`)               |
| [`.cursor/rules/`](.cursor/rules/) | Cursor scoped rules (`.mdc`)                            |

## Forking for a new startup

1. Rename `@starter/source` and update import paths (`@starter/shared`).
2. Run `pnpm configure` and replace demo UI in `apps/web`.
3. Extend Prisma models beyond the starter `User` / `Payment` shapes as needed.
4. Configure GitHub secrets/variables and ECS task definitions.
5. Add observability and IaC as needed.

## License

MIT
