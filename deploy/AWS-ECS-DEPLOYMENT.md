# AWS ECS application deployment

`.github/workflows/deploy-application.yml` is a manual, protected-environment deployment. It builds the backend and frontend with commit-SHA image tags, pushes both images to Sydney ECR, registers new ECS task-definition revisions, and waits for each service to stabilize. It uses GitHub OIDC; no long-lived AWS access key is stored in GitHub.

## GitHub configuration

Create a protected GitHub environment named `demo`, require the intended deployment approval, and add these **environment variables** from the standalone Terraform outputs:

- `GITHUB_DEPLOY_ROLE_ARN` ← `github_deploy_role_arn`
- `BACKEND_ECR_REPOSITORY_URL` ← `backend_ecr_repository_url`
- `FRONTEND_ECR_REPOSITORY_URL` ← `frontend_ecr_repository_url`
- `ECS_CLUSTER_NAME` ← `ecs_cluster_name`
- `BACKEND_SERVICE_NAME` ← `backend_service_name`
- `FRONTEND_SERVICE_NAME` ← `frontend_service_name`
- `BACKEND_TASK_FAMILY` ← `backend_task_family`
- `FRONTEND_TASK_FAMILY` ← `frontend_task_family`
- `BACKEND_PRIVATE_URL` ← `backend_private_url`

The Terraform `github_repository` value must be `devbhargav10/Endpoint-Posture-Java`, and `github_deploy_environment` must match `demo`. The OIDC trust policy requires both exact claims.

The frontend build-time `BACKEND_URL` uses private Cloud Map DNS. Public browser `/api/*` requests go through the ALB directly to the backend; the frontend task does not need public ALB or internet egress. The Windows worker stays external and is not deployed as an ECS task.

Before the first deployment, apply the reviewed infrastructure configuration and confirm the task families/services and ECR repositories exist. Then run **Deploy application to ECS** from the default branch. Image tags are immutable Git commit SHAs. The workflow updates the two existing task families and services, not Terraform state. ECS services ignore task-definition revision changes so a later infrastructure plan does not revert the deployed image; changes to task environment/secrets still require a reviewed Terraform apply and redeployment.

The workflow does not run Terraform or create infrastructure. Keep PowerShell collection disabled until endpoint credential lifecycle and live WinRM acceptance are complete.

## AWS Sydney handoff

Target region: **`ap-southeast-2`**. This section is a deployment handoff only; no AWS resources were created as part of test-phase completion.

### Infrastructure boundary and prerequisites

The checked-in Terraform root currently creates a VPC with public, application and isolated data subnets, security groups, optional NAT egress, and encrypted private RDS PostgreSQL. It does not create ECS clusters/services, ECR repositories, task definitions, an ALB, Cloud Map, Route 53 records, ACM certificates or CloudWatch log groups. The deployment workflow expects those platform resources and several output values to exist already. Before deployment, provide a reviewed platform configuration for those resources, or confirm that an approved shared platform stack supplies them. Do not treat `terraform apply` in this repository as a complete application deployment.

Required services and purpose:

- ECS Fargate Linux services for the backend and frontend, with separate task roles, task definitions, health checks and private application subnets.
- ECR repositories for immutable backend and frontend images.
- RDS PostgreSQL 16 in private data subnets, encrypted at rest, not publicly accessible, with automated backups and a tested restore procedure.
- An internet-facing ALB with ACM TLS termination for the browser/API entry point. Route `/api/*` to the backend and the remaining application routes to the frontend. Backend task ingress is limited to the ALB and the approved worker security-group path.
- Cloud Map private DNS for backend-to-backend service lookup used by the frontend server runtime.
- Secrets Manager for RDS-managed credentials and application secrets. GitHub OIDC is used for deployment; do not add long-lived AWS keys to GitHub.
- CloudWatch Logs and alarms for task health, application errors, database availability/storage, load balancer target health and worker-facing API failures.
- Route 53 (or the approved DNS provider) and ACM for the application hostname and TLS certificate.

The Windows worker remains an external Windows machine. It is not an ECS/Fargate workload. It needs outbound HTTPS to the backend. It needs no inbound connection for local collection. If a separate test endpoint is used, allow only WinRM HTTPS on TCP 5986 from the worker to that endpoint, and retain certificate validation and least-privilege CIM permissions.

### Configuration and networking

Confirm PostgreSQL 16 availability and the selected instance class in Sydney. Supply a unique non-overlapping VPC CIDR, two approved availability zones, subnet ranges, approved HTTPS ingress CIDRs, and the organization's backup/deletion-protection policy. Keep RDS ingress restricted to the backend security group on TCP 5432. Do not expose PostgreSQL publicly.

Set the deploy workflow's protected `demo` environment variables from the actual platform outputs. Configure backend and frontend task environments from the reviewed task definitions. Put database credentials, JWT signing material, posture API keys and any enrollment/bootstrap secrets in Secrets Manager or another approved secret store; inject them at runtime. Keep `EP_POWERSHELL_EXECUTION_ENABLED=false` as the deployed default. The Windows worker uses its own protected configuration and DPAPI state on the external Windows host.

The current Terraform examples use `ap-south-1` and are examples only. Create a reviewed Sydney-specific variables file and backend state configuration before applying anything. Verify VPC CIDR overlap with connected networks and decide whether a single NAT gateway, one per AZ, or approved VPC endpoints meet egress and availability requirements. The data subnet route table should remain isolated.

### Deployment sequence

1. Confirm the infrastructure owner, account, `ap-southeast-2`, CIDR plan, DNS hostname, TLS ownership, budget alarms and rollback authority.
2. Prepare and review Sydney-specific infrastructure inputs. Run Terraform formatting, validation and plan review. Confirm the platform resources missing from this repository's Terraform are supplied by an approved stack.
3. Apply the reviewed infrastructure and verify RDS, ECS, ECR, ALB, Cloud Map, security groups, logs, DNS and certificate readiness.
4. Configure the protected GitHub `demo` environment with the exact role ARN, repository URLs, cluster/service/task-family names and private backend URL. Verify the OIDC trust policy's repository and environment claims.
5. Deploy the selected commit SHA using the manual **Deploy application to ECS** workflow. Wait for both ECS services to stabilize and check target health and migration logs.
6. Keep PowerShell execution disabled. Configure and enroll the external Windows worker only after backend HTTPS and DNS are verified. Run the acceptance checks below against an explicitly authorized test endpoint.

### Rollback

Record the last known good backend and frontend image SHA tags and task-definition revisions before deployment. If health checks or acceptance fail, stop test jobs and use the deployment workflow to redeploy both previous image SHA tags, then wait for ECS stabilization. Do not roll back the database by deleting resources or restoring a snapshot unless the approved recovery plan requires it. Database migrations must remain backward compatible with the prior application revision; if a migration is not backward compatible, pause rollback and follow a reviewed database recovery procedure. Keep pre-deployment automated backups and a final snapshot on any planned database replacement.

### Post-deployment acceptance

- Confirm HTTPS certificate/hostname, frontend load, authenticated login, role-denied paths, backend health and database connectivity.
- Confirm Flyway migration version and inspect backend logs for migration or connection errors.
- Confirm simulator mode is isolated and synthetic provenance is visible; verify one posture job and one hardware job through the normal application services and dashboard.
- Confirm duplicate result handling, pagination/filtering and audit history using the deployed APIs.
- Enroll the external worker with a single-use token, verify heartbeat and key revocation behavior, then perform controlled posture and hardware collection only after dedicated service-account, WMI, DPAPI, TLS and certificate acceptance.
- Verify worker outbox recovery across a network interruption and service restart; confirm only a matching backend receipt acknowledges delivery.
- Confirm CloudWatch alarms, logs, RDS backup retention and a restore test plan. Record final image SHA, migration version and acceptance evidence in PR #30.

### Resource and cost planning estimate

These are **planning estimates**, not a quote or a Terraform sizing decision. A small continuously running test environment could start with one backend Fargate task (0.5 vCPU/1 GiB), one frontend task (0.25 vCPU/0.5 GiB), single-AZ `db.t4g.small` PostgreSQL with 50 GiB gp3 storage, one ALB, one NAT gateway if required, and low-volume CloudWatch logs. Reserve capacity for the JVM, test concurrency and migration headroom before accepting this size.

For roughly 730 hours/month, budget approximately **USD $150–$250/month** for this small test shape with one NAT gateway and modest traffic/log retention. A second NAT gateway, Multi-AZ RDS, higher DB/task sizes, VPC endpoints, backups beyond included allowances, data transfer, public IPv4 addresses, or heavier logs can increase the total materially. This estimate excludes tax, support plans and the external Windows machine. Recalculate with the [AWS Pricing Calculator](https://calculator.aws/) for `ap-southeast-2` and the approved account before provisioning. Fargate billing depends on requested vCPU, memory, OS and storage; RDS pricing depends on region, DB class, storage and backup usage; ALB billing includes load balancer hours plus LCU consumption; NAT gateways add hourly and processed-data charges. See [Fargate pricing](https://aws.amazon.com/fargate/pricing/), [RDS for PostgreSQL pricing](https://aws.amazon.com/rds/postgresql/pricing/), [Elastic Load Balancing pricing](https://aws.amazon.com/elasticloadbalancing/pricing/) and [Amazon VPC pricing](https://aws.amazon.com/vpc/pricing/).
