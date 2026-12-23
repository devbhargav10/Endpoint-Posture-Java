# Terraform repository reconciliation

Reviewed against Java `main` at `5e84689dd2a99dcff56299717535c392d5fc23a2` and the standalone Terraform repository's merged `main` tree at `8f48d06631282a62c735b992ce19fd273c8d471d` (merge commit for PR #2; second parent `5e8229c73ad2ea9980487a0db8588e8c58617ce7`). No AWS plan, apply, destroy, or state operation was run.

## File and resource reconciliation

| Java embedded path | Standalone path / replacement | Finding |
| --- | --- | --- |
| `terraform/main.tf` | `main.tf` | Same network and PostgreSQL module composition. Standalone additionally wires KMS, deployment, worker endpoint, and app connectivity inputs. |
| `terraform/provider.tf`, `versions.tf`, `.terraform.lock.hcl` | `provider.tf`, `versions.tf`, `.terraform.lock.hcl` | Provider and version configuration moved to the standalone root. The standalone main tree has its own provider lock. |
| `terraform/variables.tf` | `variables.tf` | Project/environment, network, database, and tags remain. Standalone adds deployment, image, certificate, GitHub OIDC, secret ARN, and operations inputs. |
| `terraform/outputs.tf` | `outputs.tf` | VPC, subnet, security group and RDS outputs remain. Standalone adds ALB, service/task, ECR and deployment role outputs. |
| `terraform/environments/*.tfvars.example` and `*.backend.hcl.example` | `environments/` | Dev, staging, and production examples remain; standalone also has demo examples. |
| `terraform/modules/network/*` | `modules/network/*` | VPC, IGW, public/application/data subnets, route tables, NAT, and edge/worker/application groups remain. Standalone adds flow logs, a cleared default SG, frontend/endpoints groups, explicit ingress/egress rule resources, endpoint security controls, and additional outputs/inputs. |
| `terraform/modules/postgres/*` | `modules/postgres/*` | RDS, subnet group, encryption, backups, deletion protection, and application-only database access remain. The standalone PostgreSQL module owns the database SG and adds explicit rules plus enhanced monitoring. |
| Network module `aws_security_group.database` | PostgreSQL module `aws_security_group.this` | Duplicate database SG removed in standalone. Java PR #23 only deleted this duplicate and adjusted two README lines; standalone already contains both changes. |
| `.github/workflows/terraform.yml` | Standalone `.github/workflows/terraform.yml` | Validation belongs with the Terraform source. Standalone run `51280184681` completed successfully, including format, init without backend, validate, TFLint, Checkov, and Trivy steps. |
| No embedded equivalent | `deployment.tf` | Standalone adds ECR, ECS, ALB listeners/rules, service discovery, task/service IAM, GitHub OIDC deployment role, CloudWatch logs/alarms, and VPC endpoints. |
| No embedded equivalent | `kms.tf` | Standalone adds the environment KMS key and alias/policy. |

### Resource-level mapping

| Embedded resource or data source | Standalone main equivalent | Reconciliation |
| --- | --- | --- |
| `data.aws_availability_zones.available` | Same address at root | Retained for two-AZ placement. |
| `aws_vpc.this`, `aws_internet_gateway.this` | Same addresses in `modules/network` | Retained, with flow-log support and a cleared default security group added. |
| `aws_subnet.public`, `aws_subnet.application`, `aws_subnet.data` | Same addresses in `modules/network` | Retained; standalone adds endpoint and route-table outputs. |
| Public/application/data route tables and associations | Same resources in `modules/network` | Retained; standalone adds explicit egress rules and VPC endpoint integration. |
| `aws_eip.nat`, `aws_nat_gateway.this` | Same addresses in `modules/network` | Retained as optional NAT. |
| `aws_security_group.edge`, `worker`, `application` | Same group roles in `modules/network` | Retained; standalone adds frontend and endpoint groups and explicit rule resources. |
| `aws_security_group.database` in network module | `aws_security_group.this` in PostgreSQL module | Duplicate removed; database SG now belongs with RDS. |
| `aws_db_subnet_group.this`, `aws_db_instance.this` | Same addresses in `modules/postgres` | Retained, with KMS encryption, enhanced monitoring and explicit DB access rules. |
| None | ECR repositories, ECS cluster/services/tasks, service discovery, ALB/listeners/rules, execution/task roles, GitHub OIDC role, SNS/CloudWatch alarms, ECR/S3/logs/Secrets Manager VPC endpoints | Standalone-only application deployment and operations resources. |
| None | KMS key and alias | Standalone-only encryption key configuration. |

## References and disposition

No unique infrastructure resource or environment configuration exists only in the Java embedded tree. Runtime Java, worker, frontend, Compose, and application deployment workflows do not consume that directory. The active Java validation workflow was path-scoped to the embedded directory and is removed with it; Terraform validation now runs beside the standalone source.

The current architecture and database documentation should link to the standalone repository and describe its broader modeled scope. Old worktree handoffs and the dated HLD proposal retain their historical path descriptions as records of their original baselines; they are not build or deployment dependencies.

Standalone repository: [Endpoint-Posture-Terraform](https://github.com/devbhargav10/Endpoint-Posture-Terraform). Validation is static CI evidence only. It does not prove AWS account configuration, a reviewed plan, deployed resources, or live endpoint/ISE connectivity.

