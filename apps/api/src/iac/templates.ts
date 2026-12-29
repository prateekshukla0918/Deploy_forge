import { z } from "zod";
const name = z
  .string()
  .regex(
    /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/,
    "Use 3–32 lowercase letters, numbers or hyphens. Start with a letter.",
  );
const port = z.union([
  z.literal(8080),
  z.literal(3000),
  z.literal(8000),
  z.literal(8443),
]);
const local = z
  .object({
    provider: z.literal("local"),
    name,
    port,
    memory: z.number().int().min(64).max(192),
    cpu: z.union([z.literal(0.25), z.literal(0.5)]),
  })
  .strict();
const cloud = z
  .object({
    provider: z.literal("aws"),
    name,
    port,
    region: z.enum(["us-east-1", "us-west-2", "ap-south-1", "eu-west-1"]),
    vpc: z.cidrv4(),
    subnet: z.cidrv4(),
    instance: z.enum(["t3.micro", "t3.small"]),
    os: z.enum(["Amazon Linux 2023", "Amazon Linux 2023 Minimal"]),
    storage: z.number().int().min(8).max(30),
    inbound: z.union([z.literal(""), z.ipv4()]),
  })
  .strict();
function range(s: string) {
  const [address, bits] = s.split("/");
  const start = address.split(".").reduce((v, p) => 256 * v + Number(p), 0);
  const size = 2 ** (32 - Number(bits));
  return {
    start,
    end: start + size,
    bits: Number(bits),
    aligned: start % size === 0,
  };
}
export const configuration = z
  .discriminatedUnion("provider", [local, cloud])
  .superRefine((v, ctx) => {
    if (v.provider !== "aws") return;
    const a = range(v.vpc),
      b = range(v.subnet);
    const bad = (message: string) => ctx.addIssue({ code: "custom", message });
    if (
      !a.aligned ||
      a.bits < 16 ||
      a.bits > 27 ||
      !["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"]
        .map(range)
        .some((r) => a.start >= r.start && a.end <= r.end)
    )
      bad("Use an aligned private VPC from /16 to /27.");
    if (
      !b.aligned ||
      b.bits > 28 ||
      b.bits <= a.bits ||
      b.start < a.start ||
      b.end > a.end
    )
      bad("Use a smaller aligned subnet within the VPC, up to /28.");
    if (
      v.inbound &&
      (/^(0|127|169\.254)\./.test(v.inbound) ||
        Number(v.inbound.split(".")[0]) >= 224)
    )
      bad("Choose one unicast IPv4 source or leave inbound access closed.");
  });
export type Config = z.infer<typeof configuration>;
export const defaults: { local: Config; aws: Config } = {
  local: {
    provider: "local",
    name: "edge-demo",
    port: 8080,
    cpu: 0.25,
    memory: 96,
  },
  aws: {
    provider: "aws",
    name: "edge-cloud",
    port: 8080,
    vpc: "10.42.0.0/16",
    subnet: "10.42.1.0/24",
    region: "ap-south-1",
    os: "Amazon Linux 2023",
    instance: "t3.micro",
    storage: 8,
    inbound: "",
  },
};
export type Item = { address: string; title: string; depends: string[] };
const node = (address: string, title: string, ...depends: string[]): Item => ({
  address,
  title,
  depends,
});
export function graph(c: Config) {
  if (c.provider === "local")
    return [
      node("docker_network.private", "Docker network"),
      node("docker_image.demo", "Docker image"),
      node(
        "docker_container.demo",
        "Application",
        "docker_image.demo",
        "docker_network.private",
      ),
    ];
  return [
    node("aws_vpc.main", "VPC"),
    node("aws_subnet.public", "Public subnet", "aws_vpc.main"),
    node("aws_internet_gateway.main", "Internet gateway", "aws_vpc.main"),
    node(
      "aws_route_table.public",
      "Route table",
      "aws_vpc.main",
      "aws_internet_gateway.main",
    ),
    node(
      "aws_route_table_association.public",
      "Route association",
      "aws_route_table.public",
      "aws_subnet.public",
    ),
    node("aws_security_group.app", "Security group", "aws_vpc.main"),
    node(
      "aws_instance.app",
      "EC2 instance",
      "aws_security_group.app",
      "aws_route_table_association.public",
      "aws_subnet.public",
    ),
  ];
}
const json = (value: unknown) => JSON.stringify(value);
export const localName = (stack: string) => "df-iac-" + z.uuid().parse(stack);
export function generate(input: unknown, stack: string, project: string) {
  const c = configuration.parse(input),
    aws = c.provider === "aws",
    id = localName(stack);
  z.uuid().parse(project);
  const files: Record<string, string> = {};
  const vars = Object.entries(c).filter(([k]) => k !== "provider");
  files["variables.tf"] = vars
    .map(
      ([k, v]) =>
        'variable "' +
        k +
        '" {\n  type    = ' +
        typeof v +
        "\n  default = " +
        json(v) +
        "\n}\n",
    )
    .join("\n");
  files["terraform.tfvars.example"] =
    vars.map(([k, v]) => k + " = " + json(v)).join("\n") + "\n";
  const backend = `terraform {
  required_version = ">= 1.9.0, < 2.0.0"
  backend "local" {}
  required_providers {
    ${aws ? 'aws = { source = "hashicorp/aws", version = "5.100.0" }' : 'docker = { source = "kreuzwerker/docker", version = "3.6.2" }'}
  }
}
`;
  if (!aws) {
    files["providers.tf"] =
      backend +
      `
provider "docker" {
  host = "unix://${'${pathexpand("~/.colima/deployforge/docker.sock")}'}"
}
`;
    files["image/Dockerfile"] = `FROM node:22-alpine
LABEL io.deployforge.stack="${stack}" io.deployforge.project="${project}"
USER node
CMD ["node","-e","require('http').createServer((_,r)=>r.end('DeployForge IaC ${stack}')).listen(Number(process.env.APP_PORT),'0.0.0.0')"]
`;
    files["main.tf"] = `locals {
  stack = "${stack}"
  label = "${id}"
}

resource "docker_network" "private" {
  name = local.label
  labels {
    label = "io.deployforge.stack"
    value = local.stack
  }
}

resource "docker_image" "demo" {
  name = "${id}:local"
  build {
    context     = "./image"
    pull_parent = false
    version     = "1"
  }
  triggers = { dockerfile = filesha256("./image/Dockerfile") }
}

resource "docker_container" "demo" {
  name                  = local.label
  image                 = docker_image.demo.image_id
  memory                = var.memory
  memory_swap           = var.memory * 2
  cpu_period            = 100000
  cpu_quota             = var.cpu * 100000
  user                  = "node"
  read_only             = true
  security_opts         = ["no-new-privileges:true"]
  destroy_grace_seconds = 1
  env                   = ["APP_PORT=${"${var.port}"}", "DEMO_NAME=${"${var.name}"}"]
  capabilities {
    drop = ["ALL"]
  }
  labels {
    label = "io.deployforge.stack"
    value = local.stack
  }
  networks_advanced {
    name = docker_network.private.name
  }
  ports {
    internal = var.port
    ip       = "127.0.0.1"
  }
}
`;
    files["outputs.tf"] = `output "container_id" {
  value = docker_container.demo.id
}
output "network_id" {
  value = docker_network.private.id
}
output "image_id" {
  value = docker_image.demo.image_id
}
output "application_url" {
  value = "http://127.0.0.1:${"${docker_container.demo.ports[0].external}"}"
}
`;
  } else {
    files["variables.tf"] += `
variable "approved_account" {
  description = "Operator-approved AWS account ID"
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.approved_account))
    error_message = "Provide a 12-digit authorized account ID."
  }
}
`;
    files["providers.tf"] =
      backend +
      `
provider "aws" {
  region              = var.region
  allowed_account_ids = [var.approved_account]
  default_tags {
    tags = {
      ManagedBy = "DeployForge"
      Stack     = "${stack}"
      Project   = "${project}"
    }
  }
}
data "aws_caller_identity" "current" {}
`;
    files["main.tf"] = `locals {
  prefix = "${"${var.name}"}-${stack.slice(0, 8)}"
}
data "aws_ami" "linux" {
  most_recent = true
  owners      = ["amazon"]
  filter {
    name   = "name"
    values = [var.os == "Amazon Linux 2023 Minimal" ? "al2023-ami-minimal-2023.*-kernel-6.1-x86_64" : "al2023-ami-2023.*-kernel-6.1-x86_64"]
  }
  filter {
    name   = "state"
    values = ["available"]
  }
}
resource "aws_vpc" "main" {
  cidr_block           = var.vpc
  enable_dns_hostnames = true
  tags                 = { Name = local.prefix }
}
resource "aws_subnet" "public" {
  vpc_id                  = aws_vpc.main.id
  cidr_block              = var.subnet
  map_public_ip_on_launch = false
  tags                    = { Name = "${"${local.prefix}"}-public" }
}
resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = local.prefix }
}
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id
  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }
  tags = { Name = local.prefix }
}
resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}
resource "aws_security_group" "app" {
  name   = local.prefix
  vpc_id = aws_vpc.main.id
  dynamic "ingress" {
    for_each = var.inbound == "" ? [] : [var.inbound]
    content {
      protocol    = "tcp"
      from_port   = var.port
      to_port     = var.port
      cidr_blocks = ["${"${ingress.value}"}/32"]
    }
  }
  egress = []
  tags   = { Name = local.prefix }
}
resource "aws_instance" "app" {
  ami                         = data.aws_ami.linux.id
  instance_type               = var.instance
  subnet_id                   = aws_subnet.public.id
  vpc_security_group_ids      = [aws_security_group.app.id]
  associate_public_ip_address = var.inbound != ""
  depends_on                  = [aws_route_table_association.public]
  metadata_options {
    http_tokens = "required"
  }
  root_block_device {
    encrypted   = true
    volume_type = "gp3"
    volume_size = var.storage
  }
  tags = { Name = local.prefix }
}
`;
    files["outputs.tf"] = `output "vpc_id" {
  value = aws_vpc.main.id
}
output "subnet_id" {
  value = aws_subnet.public.id
}
output "instance_id" {
  value = aws_instance.app.id
}
output "private_ip" {
  value = aws_instance.app.private_ip
}
output "public_ip" {
  value = aws_instance.app.public_ip
}
`;
  }
  return files;
}
