resource "aws_ecr_repository" "platform" {
  name         = "anbaric-${var.environment}-platform"
  force_delete = true
}

locals {
  image_sources_hash = var.build_image ? sha1(join("", [for file in fileset(var.source_root, "{*/src/**,*/tsconfig.build.json,tsconfig.build.base.json,anbaric-cloud-hosting/Dockerfile,package-lock.json}") : filesha1("${var.source_root}/${file}")])) : sha1(var.platform_image)
  platform_image     = var.platform_image != "" ? var.platform_image : "${aws_ecr_repository.platform.repository_url}:latest"
  /* Every secret this tenant has lives under anbaric-tenant/<environment>/<geography>/<slug>/ -
     platform/ for the stack's own, apps/ for what its apps keep - so neither another
     deployment nor another region can share a name with it. The control plane writes
     the database URLs under the same prefix, so the two must agree. */
  secret_prefix = "anbaric-tenant/${var.environment_name}/${split("-", var.aws_region)[0]}/${var.tenant}"
  # What the platform stamps on the app tasks it launches: the caller's tags and the tenant's name.
  app_task_tags = length(var.resource_tags) == 0 ? {} : merge(var.resource_tags, { "anbaric:tenant" = var.tenant })
}

resource "terraform_data" "platform_image" {
  count = var.build_image ? 1 : 0

  triggers_replace = {
    sources = local.image_sources_hash
  }

  provisioner "local-exec" {
    command = <<-EOT
      aws ecr get-login-password --region ${var.aws_region} | docker login --username AWS --password-stdin ${aws_ecr_repository.platform.repository_url}
      docker build --platform linux/amd64 -t ${aws_ecr_repository.platform.repository_url}:latest -f ${var.source_root}/anbaric-cloud-hosting/Dockerfile ${var.source_root}
      docker push ${aws_ecr_repository.platform.repository_url}:latest
    EOT
  }
}

/* The tenant's Anbaric Extended Services key, which central derives and writes
   beside the database URLs; the platform derives each app's own key from it.
   Only read where a deployment serves this tenant's geography. */
data "aws_secretsmanager_secret" "extended_services_key" {
  count = var.extended_services_url == "" ? 0 : 1
  name  = "${local.secret_prefix}/platform/extended-services-key"
}

/* This tenant's two connection URLs, one for the platform's own data and one
   handed to every app it deploys. Both are written before the stack is applied -
   by the control plane during signup, or by the root for a self-hosted install -
   because creating a database and a role in a shared cluster is SQL, not
   infrastructure, and takes no time at all. The platform never holds a
   credential that can reach any database but its own. */
data "aws_secretsmanager_secret" "database_url" {
  name = "${local.secret_prefix}/platform/database-url"
}

data "aws_secretsmanager_secret" "app_db_url" {
  name = "${local.secret_prefix}/platform/app-db-url"
}

resource "aws_secretsmanager_secret" "auth0_client_secret" {
  name                    = "${local.secret_prefix}/platform/auth0-client-secret"
  recovery_window_in_days = 0

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_secretsmanager_secret_version" "auth0_client_secret" {
  secret_id     = aws_secretsmanager_secret.auth0_client_secret.id
  secret_string = var.auth0_client_secret == "" ? "unused" : var.auth0_client_secret
}

# Signs the platform's stateless session cookies. Generated here so no secret
# value is handled by hand; rotating it (tofu taint) just forces re-login.
resource "random_password" "session_signing" {
  length  = 48
  special = false
}

resource "aws_secretsmanager_secret" "session_signing" {
  name                    = "${local.secret_prefix}/platform/session-signing-secret"
  recovery_window_in_days = 0

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_secretsmanager_secret_version" "session_signing" {
  secret_id     = aws_secretsmanager_secret.session_signing.id
  secret_string = random_password.session_signing.result
}

resource "aws_cloudwatch_log_group" "platform" {
  name              = "/anbaric/${var.environment}/platform"
  retention_in_days = 30
}

resource "aws_iam_role" "execution" {
  name = "anbaric-${var.environment}-execution"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Action    = "sts:AssumeRole"
      Effect    = "Allow"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "execution" {
  role       = aws_iam_role.execution.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "read_secrets" {
  name = "read-platform-secrets"
  role = aws_iam_role.execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = "secretsmanager:GetSecretValue"
      Resource = concat([
        data.aws_secretsmanager_secret.database_url.arn,
        aws_secretsmanager_secret.auth0_client_secret.arn,
        aws_secretsmanager_secret.session_signing.arn,
        ], var.deploy_additional_services ? [var.additional_services_api_key_secret_arn] : [],
        data.aws_secretsmanager_secret.extended_services_key[*].arn,
      var.ai_gateway_token_secret_arn == "" ? [] : [var.ai_gateway_token_secret_arn])
    }]
  })
}

resource "aws_ecs_cluster" "anbaric" {
  name = "anbaric-${var.environment}"
}

/* The platform deploys apps through the Fargate build layer: CodeBuild bakes
   each app image and every app becomes its own ECS service in this cluster,
   reached through Cloud Map DNS. */
resource "aws_ecs_task_definition" "platform" {
  family                   = "anbaric-${var.environment}-platform"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = var.cpu
  memory                   = var.memory
  execution_role_arn       = aws_iam_role.execution.arn
  task_role_arn            = aws_iam_role.platform_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name      = "platform"
    image     = local.platform_image
    essential = true

    portMappings = [
      { containerPort = var.hosting_port, protocol = "tcp" },
      { containerPort = var.internal_port, protocol = "tcp" },
    ]

    environment = concat([
      { name = "ANBARIC_HOSTING_PORT", value = tostring(var.hosting_port) },
      { name = "ANBARIC_INTERNAL_PORT", value = tostring(var.internal_port) },
      { name = "ANBARIC_PLATFORM_INTERNAL_URL", value = "http://platform.${aws_service_discovery_private_dns_namespace.anbaric.name}:${var.internal_port}" },
      { name = "ANBARIC_PLATFORM_PUBLIC_URL", value = local.platform_public_url },
      { name = "ANBARIC_BUILD_LAYER", value = "fargate" },
      { name = "ANBARIC_AWS_CLUSTER", value = aws_ecs_cluster.anbaric.name },
      { name = "ANBARIC_AWS_SUBNETS", value = join(",", var.subnet_ids) },
      { name = "ANBARIC_AWS_APP_SECURITY_GROUP", value = aws_security_group.apps.id },
      { name = "ANBARIC_AWS_NAMESPACE_ID", value = aws_service_discovery_private_dns_namespace.anbaric.id },
      { name = "ANBARIC_AWS_NAMESPACE_NAME", value = aws_service_discovery_private_dns_namespace.anbaric.name },
      { name = "ANBARIC_AWS_APPS_REPOSITORY", value = aws_ecr_repository.apps.repository_url },
      { name = "ANBARIC_AWS_BUILD_BUCKET", value = aws_s3_bucket.app_builds.bucket },
      { name = "ANBARIC_AWS_BUILD_PROJECT", value = aws_codebuild_project.app_build.name },
      { name = "ANBARIC_AWS_BASE_IMAGE", value = local.platform_image },
      { name = "ANBARIC_AWS_APP_EXECUTION_ROLE", value = aws_iam_role.app_execution.arn },
      { name = "ANBARIC_AWS_APPS_LOG_GROUP", value = aws_cloudwatch_log_group.apps.name },
      { name = "ANBARIC_AWS_APPS_LOG_GROUP_ARN", value = aws_cloudwatch_log_group.apps.arn },
      { name = "ANBARIC_SQL_SCHEMA", value = "anbaric_app_data" },
      { name = "ANBARIC_FILE_STORAGE_BUCKET", value = aws_s3_bucket.files.bucket },
      { name = "ANBARIC_AWS_APP_SQL_URL_SECRET", value = data.aws_secretsmanager_secret.app_db_url.arn },
      ], [for name, value in var.extra_environment : { name = name, value = value }], var.tenant == "" ? [] : [
      { name = "ANBARIC_TENANT", value = var.tenant },
      { name = "ANBARIC_APP_SECRET_PREFIX", value = "${local.secret_prefix}/apps/" },
      ], var.auth0_domain == "" ? [] : [
      { name = "ANBARIC_AUTHENTICATOR", value = "anbaric-cloud-hosting-auth-auth0" },
      { name = "ANBARIC_AUTH0_DOMAIN", value = var.auth0_domain },
      { name = "ANBARIC_AUTH0_CLIENT_ID", value = var.auth0_client_id },
      ], [
      ], var.extended_services_url == "" ? [] : [
      { name = "ANBARIC_EXTENDED_SERVICES_URL", value = var.extended_services_url },
      ], var.deploy_additional_services ? [
      { name = "ANBARIC_SERVICES_URL", value = "http://additional-services.${aws_service_discovery_private_dns_namespace.anbaric.name}:8790" },
      ] : [], var.ai_gateway_url == "" ? [] : [
      { name = "ANBARIC_AI_GATEWAY_URL", value = var.ai_gateway_url },
      ], var.agentic_model == "" ? [] : [
      { name = "ANBARIC_AGENTIC_MODEL", value = var.agentic_model },
      ], var.notifier_from == "" ? [] : [
      { name = "ANBARIC_NOTIFIER_FROM", value = var.notifier_from },
      { name = "ANBARIC_PUBLIC_URL", value = local.platform_public_url },
      ], length(local.app_task_tags) == 0 ? [] : [
      { name = "ANBARIC_RESOURCE_TAGS", value = join(",", [for key, value in local.app_task_tags : "${key}=${value}"]) },
    ])

    secrets = concat([
      { name = "ANBARIC_DATABASE_URL", valueFrom = data.aws_secretsmanager_secret.database_url.arn },
      { name = "ANBARIC_SESSION_SIGNING_SECRET", valueFrom = aws_secretsmanager_secret.session_signing.arn },
      ], var.auth0_domain == "" ? [] : [
      { name = "ANBARIC_AUTH0_CLIENT_SECRET", valueFrom = aws_secretsmanager_secret.auth0_client_secret.arn },
      ], var.deploy_additional_services ? [
      { name = "ANBARIC_SERVICES_API_KEY", valueFrom = var.additional_services_api_key_secret_arn },
      ] : [], var.ai_gateway_token_secret_arn == "" ? [] : [
      { name = "ANBARIC_AI_GATEWAY_TOKEN", valueFrom = var.ai_gateway_token_secret_arn },
      ], [for secret in data.aws_secretsmanager_secret.extended_services_key : {
        name = "ANBARIC_EXTENDED_SERVICES_TENANT_KEY", valueFrom = secret.arn
    }])

    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.platform.name
        "awslogs-region"        = var.aws_region
        "awslogs-stream-prefix" = "platform"
      }
    }
  }])
}

resource "aws_lb_target_group" "platform" {
  name        = "anbaric-${var.environment}"
  port        = var.hosting_port
  protocol    = "HTTP"
  vpc_id      = var.vpc_id
  target_type = "ip"

  health_check {
    path                = "/ping"
    healthy_threshold   = 2
    unhealthy_threshold = 3
    interval            = 15
  }

  /* A target group cannot be deleted while the listener rule points at it,
     and anything that forces a new one - a rename, a new VPC - would otherwise
     try exactly that and fail. Making the new one first lets the rule move
     across before the old one goes. */
  lifecycle {
    create_before_destroy = true
  }
}

/* How this tenant claims its share of the cell's load balancer. The edge
   resolves the tenant from the routing cookie and stamps x-anbaric-tenant, so
   the header is the only thing that distinguishes one tenant's traffic from
   another's here. Priorities come from the control plane rather than from a
   hash or a sorted position: both of those collide or renumber when tenants
   come and go, and a clashing priority is a failed signup. */
resource "aws_lb_listener_rule" "tenant" {
  listener_arn = var.load_balancer_listener_arn
  priority     = var.load_balancer_rule_priority

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.platform.arn
  }

  condition {
    http_header {
      http_header_name = "x-anbaric-tenant"
      values           = [var.tenant]
    }
  }
}

/* Consumer registrations and running apps are in-memory and in-task, so the
   platform must stay a single task until they are persisted. */
resource "aws_ecs_service" "platform" {
  name                 = "anbaric-${var.environment}-platform"
  cluster              = aws_ecs_cluster.anbaric.id
  task_definition      = aws_ecs_task_definition.platform.arn
  desired_count        = 1
  launch_type          = "FARGATE"
  force_new_deployment = true
  propagate_tags       = "SERVICE"

  triggers = {
    redeployment = var.redeployment_trigger != "" ? var.redeployment_trigger : local.image_sources_hash
  }

  network_configuration {
    subnets          = var.subnet_ids
    security_groups  = [aws_security_group.platform.id]
    assign_public_ip = true
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.platform.arn
    container_name   = "platform"
    container_port   = var.hosting_port
  }

  service_registries {
    registry_arn = aws_service_discovery_service.platform.arn
  }

  depends_on = [aws_lb_listener_rule.tenant, terraform_data.platform_image]
}
