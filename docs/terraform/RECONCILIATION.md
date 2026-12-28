# Terraform source-of-truth reconciliation

Reviewed against Java `main` at `a379072f8c446e30e9aa4a6abbbe4f47bbad246b` and standalone Terraform `main` at `8f48d06631282a62c735b992ce19fd273c8d471d` on 2026-12-28.

## Ownership decision

- `Endpoint-Posture-Java` owns the Spring Boot API, PostgreSQL migrations, Next.js dashboard, Windows worker runtime, simulator, application tests, and application CI.
- [`Endpoint-Posture-Terraform`](https://github.com/devbhargav10/Endpoint-Posture-Terraform) owns all Terraform source, infrastructure modules, environment examples, infrastructure documentation, and Terraform validation/security workflows.
- The Java repository must not retain a second infrastructure implementation or a Terraform workflow scoped to an embedded `terraform/` directory.

## Reconciliation

| Java embedded path | Standalone replacement | Disposition |
|---|---|---|
| `terraform/main.tf` | `main.tf` | Network and PostgreSQL composition is retained in the standalone root, which also composes deployment resources. |
| `terraform/provider.tf`, `versions.tf`, `.terraform.lock.hcl` | Standalone root equivalents | Provider and version pinning are owned by the infrastructure repository. |
| `terraform/variables.tf`, `outputs.tf` | Standalone root equivalents | Environment, network, database, deployment inputs and outputs are maintained in one place. |
| `terraform/environments/` | Standalone `environments/` | Dev, demo, staging, production, and backend examples are maintained with the infrastructure source. |
| `terraform/modules/network/` | Standalone `modules/network/` | VPC, subnets, routing, NAT, flow logs, security groups, explicit rules, and VPC endpoints are maintained in the standalone module. |
| `terraform/modules/postgres/` | Standalone `modules/postgres/` | Encrypted private PostgreSQL, subnet group, backups, monitoring, and database access rules are maintained in the standalone module. |
| `.github/workflows/terraform.yml` | Standalone `.github/workflows/terraform.yml` | Format, backend-free validation, TFLint, Checkov, and Trivy run beside the Terraform source. |

The standalone repository additionally owns ECR, ECS Fargate, ALB/listeners, Cloud Map service discovery, deployment IAM, GitHub OIDC, KMS, CloudWatch logs/alarms, and VPC endpoints. The Windows worker remains an external Windows service, not an ECS task.

## Validation boundary

The standalone Terraform CI has passed its recorded validation and security checks. That is static configuration evidence only. No backend state initialization, account-specific plan, apply, destroy, or AWS resource mutation is authorized or implied by this reconciliation.

The application remains in test phase. The Java CI validates backend, frontend, worker, API integration, and container builds; it does not run Terraform or deploy application images.
