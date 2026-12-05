# AI HR Data Copilot

A full-stack natural-language HR analytics application powered by **Next.js App Router**, **LangGraph.js**, **DeepSeek** (OpenAI-compatible API), **Microsoft SQL Server (`mssql`)**, **Zod**, **`node-sql-parser`**, **Recharts**, and **Tailwind CSS**.

## Architecture

- `app/page.tsx`, `app/layout.tsx` — Application shell and responsive corporate UI.
- `app/api/ask/route.ts` — Node.js Route Handler accepting natural-language HR questions and returning analysis (supports real-time NDJSON progress streaming).
- `app/api/health/route.ts` — Live SQL Server connectivity check, approved schema metadata, and schema-supported example questions.
- `lib/db/` — Reusable `mssql` connection pool (`pool.ts`), env configuration preserving spaces in `MSSQL_DATABASE` (`config.ts`), `INFORMATION_SCHEMA` discovery filtered to `ALLOWED_TABLES` with PII stripping (`schema.ts`), and bounded query execution (`execute.ts`).
- `lib/security/sqlValidator.ts` — Defense-in-depth T-SQL validator using `node-sql-parser` (`TransactSQL`), single-statement `SELECT` enforcement, comment/DML/DDL/system-table blocking, table/column allowlisting, PII/identifier protection, and `TOP` row limits.
- `lib/ai/` — DeepSeek client (`client.ts`), configurable HR metric definitions (`metrics.ts`), and prompts (`prompts.ts`).
- `lib/graph/` — LangGraph.js state machine (`state.ts`, `nodes.ts`, `workflow.ts`) with intent classification, schema inspection, feasibility verification, bounded SQL self-repair (default max 2 repair attempts), execution, and evidence-based analysis.
- `components/` — Question input, workflow trace, insight cards, Recharts visualizations, results table, expandable SQL inspector, and connection banner.

## Configuration

Copy `.env.example` to `.env.local` and set your environment values:

```env
DEEPSEEK_API_KEY=your_deepseek_api_key_here
DEEPSEEK_MODEL=deepseek-chat
DEEPSEEK_BASE_URL=https://api.deepseek.com

MSSQL_SERVER=localhost\SQLEXPRESS01
MSSQL_PORT=
MSSQL_DATABASE=HR_Analytics
MSSQL_USER=hr_copilot_readonly
MSSQL_PASSWORD=your_sql_server_password_here
MSSQL_ENCRYPT=true
MSSQL_TRUST_SERVER_CERTIFICATE=true

ALLOWED_TABLES=dbo.Attrition_HR
```

### Recommended Read-Only SQL Server Setup

Because the Node.js `mssql` (`tedious`) driver connects over TCP/IP with SQL Server Authentication, ensure that:
1. **Mixed Mode Authentication** (SQL Server and Windows Authentication mode) is enabled on your SQL Server instance (`SQLEXPRESS01`).
2. **TCP/IP** is enabled in SQL Server Configuration Manager (with either a static TCP port configured in `MSSQL_PORT`, or the **SQL Server Browser** service running for named instances like `localhost\SQLEXPRESS01`).
3. A dedicated read-only SQL login is granted `SELECT` permission **only** on approved HR reporting tables or views (never `db_owner` or write permissions):

```sql
CREATE LOGIN [hr_copilot_readonly] WITH PASSWORD = 'ChooseAStrongPassword!';
GO
USE [HR_Analytics];
CREATE USER [hr_copilot_readonly] FOR LOGIN [hr_copilot_readonly];
GRANT SELECT ON OBJECT::[dbo].[Attrition_HR] TO [hr_copilot_readonly];
```

## Docker

This repository includes a multi-stage `Dockerfile` (using Next.js `output: "standalone"`), `.dockerignore`, and `docker-compose.yml`.

### Build and Run with Docker Compose

1. Create `.env.local` from `.env.example` (never commit `.env.local` to GitHub — it is excluded by both `.gitignore` and `.dockerignore`).
2. If your SQL Server runs on the host machine (outside Docker), set:
   ```env
   MSSQL_SERVER=host.docker.internal
   MSSQL_PORT=1433
   ```
   *(Inside a container, `localhost` refers to the container itself, not your host Windows/macOS machine.)*
3. Build and start the container:
   ```bash
   docker compose up --build -d
   ```
4. Open http://localhost:3000.

### Build and Run with Docker CLI

```bash
docker build -t ai-hr-data-copilot .
docker run --rm -p 3000:3000 --env-file .env.local --add-host=host.docker.internal:host-gateway ai-hr-data-copilot
```

## Pushing to GitHub

`.gitignore` excludes `node_modules`, `.next`, and `.env*` secret files (while keeping `.env.example` committed):

```bash
git init
git add .
git status   # Verify .env.local is NOT listed
git commit -m "Initial commit: AI HR Data Copilot"
git branch -M main
git remote add origin <your-github-repo-url>
git push -u origin main
```

## AWS Deployment (Amazon ECR & AWS App Runner)

[`.github/workflows/deploy-ecr.yml`](.github/workflows/deploy-ecr.yml) runs `typecheck` and `vitest` on every push to `main`, builds the Docker image from `Dockerfile`, and pushes `:latest` and `:<commit-sha>` tags to **Amazon ECR**.

### 1. Create the Amazon ECR Repository
In the AWS Console (or AWS CLI):
```bash
aws ecr create-repository --repository-name hr-copilot --region us-east-1
```

### 2. Configure GitHub Repository Secrets & Variables
In your GitHub repository (**Settings → Secrets and variables → Actions**):
- **Secrets**:
  - `AWS_ACCESS_KEY_ID` — IAM user key with `AmazonEC2ContainerRegistryPowerUser` (and optionally `AWSAppRunnerFullAccess`)
  - `AWS_SECRET_ACCESS_KEY`
  - `APP_RUNNER_SERVICE_ARN` *(optional — triggers an App Runner deployment after ECR push)*
- **Variables** *(optional; defaults shown)*:
  - `AWS_REGION` (`us-east-1`)
  - `ECR_REPOSITORY` (`hr-copilot`)

### 3. Deploy the ECR Image on AWS App Runner
1. Open **AWS App Runner → Create service → Container registry → Amazon ECR**.
2. Select `<account-id>.dkr.ecr.<region>.amazonaws.com/hr-copilot:latest` and enable **Automatic** deployment trigger.
3. Set **Port** to `3000` and **Health check** protocol to **HTTP** on `/api/health`.
4. Add your runtime environment variables (`DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL=deepseek-chat`, `DEEPSEEK_BASE_URL=https://api.deepseek.com`, `ALLOWED_TABLES=dbo.Attrition_HR`, plus `MSSQL_SERVER`, `MSSQL_PORT=1433`, `MSSQL_DATABASE=HR_Analytics`, `MSSQL_USER`, `MSSQL_PASSWORD`, `MSSQL_ENCRYPT=true`, `MSSQL_TRUST_SERVER_CERTIFICATE=false` pointing to **Amazon RDS for SQL Server** or another cloud-accessible SQL Server).

### Manual Push to Amazon ECR (Local CLI)
If you have AWS CLI and Docker installed locally:
```powershell
$AWS_ACCOUNT_ID = (aws sts get-caller-identity --query Account --output text)
$AWS_REGION = "us-east-1"
aws ecr get-login-password --region $AWS_REGION | docker login --username AWS --password-stdin "$AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com"
docker build -t hr-copilot .
docker tag hr-copilot:latest "$AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/hr-copilot:latest"
docker push "$AWS_ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/hr-copilot:latest"
```

## Scripts

```bash
npm run dev       # Start development server
npm run typecheck # Run TypeScript compiler check
npm test          # Run Vitest unit & security tests
npm run build     # Build standalone production bundle
npm start         # Start production server
```
