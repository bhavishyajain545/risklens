# "shop" production stack, version 2 (the pull request under review).
terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.80" }
  }
}

variable "aws_endpoint" {
  description = "Set to a local AWS mock (moto) so the example can be applied without a cloud account."
  type        = string
  default     = "http://127.0.0.1:5000"
}

provider "aws" {
  region                      = "us-east-1"
  access_key                  = "testing"
  secret_key                  = "testing"
  skip_credentials_validation = true
  skip_metadata_api_check     = true
  skip_requesting_account_id  = true
  s3_use_path_style           = true
  endpoints {
    ec2      = var.aws_endpoint
    rds      = var.aws_endpoint
    s3       = var.aws_endpoint
    iam      = var.aws_endpoint
    sts      = var.aws_endpoint
    dynamodb = var.aws_endpoint
    elbv2    = var.aws_endpoint
  }
  default_tags {
    tags = { Environment = "production", Service = "shop" }
  }
}

resource "aws_vpc" "main" {
  cidr_block = "10.20.0.0/16"
  tags       = { Name = "shop-prod" }
}

resource "aws_subnet" "private_a" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.20.16.0/20"
  availability_zone = "us-east-1a"
  tags              = { Name = "shop-prod-private-a" }
}

resource "aws_subnet" "private_b" {
  vpc_id            = aws_vpc.main.id
  cidr_block        = "10.20.2.0/24"
  availability_zone = "us-east-1b"
  tags              = { Name = "shop-prod-private-b" }
}

resource "aws_security_group" "app" {
  name        = "shop-prod-app"
  description = "shop application tier"
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "HTTPS from the internet"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    description = "Postgres for the analytics vendor"
    from_port   = 5432
    to_port     = 5432
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  ingress {
    description = "SSH for debugging"
    from_port   = 22
    to_port     = 22
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }
  egress {
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }
}

resource "aws_db_subnet_group" "orders" {
  name       = "shop-prod-orders"
  subnet_ids = [aws_subnet.private_a.id, aws_subnet.private_b.id]
}

resource "aws_db_instance" "orders" {
  identifier              = "shop-prod-orders"
  engine                  = "postgres"
  engine_version          = "16.3"
  instance_class          = "db.r5.xlarge"
  allocated_storage       = 100
  storage_type            = "gp3"
  db_name                 = "orders"
  username                = "shop"
  password                = "example-only-not-a-secret"
  db_subnet_group_name    = aws_db_subnet_group.orders.name
  vpc_security_group_ids  = [aws_security_group.app.id]
  multi_az                = true
  storage_encrypted       = true
  publicly_accessible     = false
  deletion_protection     = false
  backup_retention_period = 7
  skip_final_snapshot     = true
}

resource "aws_s3_bucket" "invoices" {
  bucket = "shop-prod-invoices"
}

resource "aws_dynamodb_table" "sessions" {
  name         = "shop-prod-sessions"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "sid"
  attribute {
    name = "sid"
    type = "S"
  }
}

resource "aws_iam_role" "app" {
  name = "shop-prod-app"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "ec2.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "app" {
  name = "shop-prod-app"
  role = aws_iam_role.app.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = "s3:*"
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem"]
        Resource = "arn:aws:dynamodb:us-east-1:*:table/shop-prod-sessions"
      }
    ]
  })
}

resource "aws_iam_role_policy_attachment" "app_admin" {
  role       = aws_iam_role.app.name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}

resource "aws_instance" "app" {
  count                  = 4
  ami                    = "ami-12c6146b"
  instance_type          = "m5.2xlarge"
  subnet_id              = aws_subnet.private_a.id
  vpc_security_group_ids = [aws_security_group.app.id]
  tags                   = { Name = "shop-prod-app-${count.index}" }
}

resource "aws_lb" "public" {
  name               = "shop-prod"
  internal           = false
  load_balancer_type = "application"
  security_groups    = [aws_security_group.app.id]
  subnets            = [aws_subnet.private_a.id, aws_subnet.private_b.id]
}
