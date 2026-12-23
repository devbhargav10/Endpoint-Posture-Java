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
