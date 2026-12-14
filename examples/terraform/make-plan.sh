#!/usr/bin/env bash
# Regenerates shop/plan.json with real Terraform against a local AWS mock (moto), no cloud account needed.
#   pip install "moto[server]" && moto_server -p 5000 &     # in another terminal
#   ./make-plan.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
work="${WORK_DIR:-$(mktemp -d)}"
mkdir -p "$work"
cp "$here/shop/v1/main.tf" "$work/main.tf"
cd "$work"
terraform init -input=false -no-color >/dev/null
terraform apply -input=false -auto-approve -no-color
cp "$here/shop/v2/main.tf" "$work/main.tf"
terraform plan -input=false -no-color -out=v2.tfplan
terraform show -json v2.tfplan > "$here/shop/plan.json"
terraform show -no-color v2.tfplan > "$here/shop/plan.txt"
echo "wrote $here/shop/plan.json"
