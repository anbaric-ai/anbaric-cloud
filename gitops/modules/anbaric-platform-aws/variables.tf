variable "environment" {
  type = string
}

/* Which deployment this stack belongs to - prod, staging - as opposed to
   `environment`, which names this one stack. Several deployments can share an
   AWS account and region, and the same person gets the same tenant slug in
   each, so every tenant-level secret is named by it as well as the slug. */
variable "environment_name" {
  type = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9]{0,15}$", var.environment_name))
    error_message = "environment_name must be a short lower-case word, such as prod or staging."
  }
}

variable "aws_region" {
  type = string
}

variable "source_root" {
  description = "Path to the monorepo root; the platform image is built from it and pushed on apply"
  type        = string
}

/* The cell this tenant sits in. Many tenants share one network and one load
   balancer; they are kept apart by their own security groups and by the
   listener rule that matches their slug, never by addresses. */
variable "vpc_id" {
  type = string
}

variable "subnet_ids" {
  type = list(string)
}

variable "load_balancer_dns_name" {
  type = string
}

variable "load_balancer_security_group_id" {
  type = string
}

variable "load_balancer_listener_arn" {
  type = string
}

variable "load_balancer_rule_priority" {
  description = "Allocated by the control plane, so two signups cannot race to the same priority"
  type        = number
}

variable "cpu" {
  type    = number
  default = 512
}

variable "memory" {
  type    = number
  default = 1024
}

variable "hosting_port" {
  type    = number
  default = 8787
}

variable "internal_port" {
  type    = number
  default = 8788
}

variable "auth0_domain" {
  description = "Auth0 tenant domain (empty disables authentication)"
  type        = string
  default     = ""
}

variable "auth0_client_id" {
  description = "Auth0 application client id for the platform's login flow"
  type        = string
  default     = ""
}

variable "auth0_client_secret" {
  description = "Auth0 application client secret for the platform's login flow"
  type        = string
  default     = ""
  sensitive   = true
}

variable "edge" {
  description = "own: this stack runs its own CloudFront distribution (self-host default). shared: a central distribution routes to this stack's ALB, so no CloudFront/ACM/domain resources are created."
  type        = string
  default     = "own"

  validation {
    condition     = contains(["own", "shared"], var.edge)
    error_message = "edge must be \"own\" or \"shared\"."
  }
}

variable "platform_image" {
  description = "Externally built platform image URI; empty builds the image from source_root"
  type        = string
  default     = ""
}

variable "build_image" {
  description = "Build and push the platform image from source_root on apply; set false when platform_image is supplied"
  type        = bool
  default     = true
}

variable "extra_environment" {
  description = "Additional environment variables for the platform task"
  type        = map(string)
  default     = {}
}

/* Also the routing key: the edge stamps it as x-anbaric-tenant and the cell's
   listener matches on it, so it must be the same shape the edge validates. */
variable "tenant" {
  description = "Tenant this stack serves (returned to the CLI during login, and matched by the listener rule)"
  type        = string

  validation {
    condition     = can(regex("^[a-z0-9-]{1,63}$", var.tenant))
    error_message = "tenant must be lower-case alphanumeric with hyphens, 1 to 63 characters."
  }
}

variable "platform_domain" {
  description = "Custom domain for the platform (e.g. staging.cloud.anbaric.ai); empty serves from the CloudFront domain"
  type        = string
  default     = ""
}

variable "platform_public_url" {
  description = "Public URL of the platform, used for the login callback; defaults to the CloudFront domain"
  type        = string
  default     = ""
}

variable "extra_pull_repository_arns" {
  description = "Additional ECR repositories the app build may pull from (e.g. an externally supplied base image)"
  type        = list(string)
  default     = []
}

variable "redeployment_trigger" {
  description = "Changing this value rolls the platform service; used when the image is built externally"
  type        = string
  default     = ""
}

variable "additional_services_image" {
  description = "Container image for the shared additional-services instance in this cluster; empty disables it"
  type        = string
  default     = ""
}

variable "additional_services_api_key_secret_arn" {
  description = "Secrets Manager ARN of the additional-services bearer API key (shared by the platform and the service)"
  type        = string
  default     = ""
}

variable "additional_services_ai_gateway_token_secret_arn" {
  description = "Secrets Manager ARN of the OpenAI-compatible gateway token used by additional-services"
  type        = string
  default     = ""
}

variable "additional_services_browserless_token_secret_arn" {
  description = "Secrets Manager ARN of the Browserless API token used by additional-services /html; empty leaves /html unauthenticated"
  type        = string
  default     = ""
}

variable "additional_services_cloudflare_account_id" {
  description = "Cloudflare account whose Browser Rendering reads pages for additional-services /html; empty leaves that tier out"
  type        = string
  default     = ""
}

variable "additional_services_cloudflare_token_secret_arn" {
  description = "Secrets Manager ARN of a Cloudflare API token with Browser Rendering - Edit; empty leaves that tier out"
  type        = string
  default     = ""
}

variable "additional_services_ai_gateway_url" {
  description = "OpenAI-compatible base URL additional-services calls (e.g. the Cloudflare AI Gateway /compat endpoint)"
  type        = string
  default     = ""
}

variable "additional_services_agentic_model" {
  description = "Model id additional-services requests (e.g. openai/gpt-4o-mini via a gateway, or gpt-4o-mini direct)"
  type        = string
  default     = ""
}

variable "additional_services_cpu" {
  description = "Fargate CPU units for the additional-services task; a tenant whose apps read large pages in bulk may need more"
  type        = string
  default     = "256"
}

variable "additional_services_memory" {
  description = "Fargate memory (MiB) for the additional-services task, which holds and parses each page it reads"
  type        = string
  default     = "512"
}

variable "ai_gateway_token_secret_arn" {
  description = "Secrets Manager ARN of the OpenAI-compatible gateway token the platform itself uses (doc generation); empty leaves the platform's LLM features off"
  type        = string
  default     = ""
}

variable "ai_gateway_url" {
  description = "OpenAI-compatible base URL the platform calls for its own LLM features (doc generation)"
  type        = string
  default     = ""
}

/* Tags the platform puts on the app tasks it launches, with the tenant's
   name added, so a tenant's compute can be told apart on the bill. Resources
   the module itself makes are tagged by the provider's default tags. */
variable "resource_tags" {
  description = "Tags for every app task this platform launches; the tenant name is added"
  type        = map(string)
  default     = {}
}

/* Email for jobs awaiting input. The platform loads a notifier module from its
   image and hands it this sender; links in the mail point at the platform's
   public URL. Empty keeps notifications off: the platform accepts them and
   delivers nothing. The sender must be an address at a verified SES identity,
   and sending out of the SES sandbox needs production access in the region. */
variable "notifier_from" {
  description = "Verified SES sender for job notifications; empty disables them"
  type        = string
  default     = ""
}

variable "agentic_model" {
  description = "Model id the platform requests for its own LLM features (doc generation)"
  type        = string
  default     = ""
}

variable "deploy_additional_services" {
  description = "Whether to run the shared additional-services instance in this cluster"
  type        = bool
  default     = false
}

variable "extended_services_url" {
  description = "Where the Anbaric Extended Services deployment for this tenant's geography answers; empty gives its apps nothing for them"
  type        = string
  default     = ""
}
