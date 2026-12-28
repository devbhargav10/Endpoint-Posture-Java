# AWS deployment sources and readiness

## Infrastructure source

All infrastructure-as-code is owned by the separate [Endpoint-Posture-Terraform repository](https://github.com/devbhargav10/Endpoint-Posture-Terraform). The Java application repository does not contain Terraform source or run Terraform validation. The standalone repository's `main` at `8f48d06631282a62c735b992ce19fd273c8d471d` contains the Sydney (`ap-southeast-2`) network, PostgreSQL, ECS Fargate, ECR, ALB, KMS, IAM/OIDC, monitoring, and VPC endpoint configuration.

Terraform validation and security scanning run alongside that infrastructure source. Successful static validation is configuration evidence only: it is not an account-specific plan, AWS deployment, or operational acceptance. Follow the standalone repository's [deployment and rollback guide](https://github.com/devbhargav10/Endpoint-Posture-Terraform/blob/main/DEPLOYMENT_AND_ROLLBACK.md) only after the project is explicitly approved to leave test phase.

## Worker and endpoint boundary

The standalone Terraform stack does not create a Windows worker EC2 instance or a Windows test endpoint. The current Java `main` also keeps PowerShell execution disabled until endpoint-credential delivery is designed and accepted. Keep worker setup and endpoint collection as a separate acceptance task; do not infer either from simulator data or the ECS deployment.

## Deployment prerequisites

Before generating a normal account-specific Terraform plan, establish and review:

- a dedicated restricted, encrypted, versioned S3 state bucket and a separate state key;
- the target account, Sydney region, VPC CIDRs, ingress source ranges and recurring cost ceiling;
- an application hostname and an issued ACM certificate in `ap-southeast-2`;
- the application database role, required secret ARNs, IAM trust and permissions, and ECR image tags;
- DNS records, ALB health checks, backups, log retention, rollback and teardown boundaries.

Do not put secrets in `.tfvars`, command arguments, logs or this repository. Do not use the application artifact bucket as Terraform state.

## Static validation evidence

On 2026-12-28, Terraform 1.17.3 and AWS provider 6.62.0 passed `terraform fmt -check -recursive`, `terraform init -backend=false -input=false -lockfile=readonly`, and `terraform validate` in the standalone repository. These checks did not configure the remote backend or change AWS resources. A normal backend initialization, account-specific plan, apply, simulator run and EC2 worker acceptance have not been completed.

For local setup and synthetic evidence, see [test-phase setup](../test-phase-setup.md) and the [simulator guide](../simulator-guide.md).
