/** Build a minimal but well-formed Terraform plan JSON around a list of resource changes. */
export function plan(changes: any[], configuration?: any): any {
  return {
    format_version: '1.2',
    terraform_version: '1.9.0',
    resource_changes: changes.map((c) => ({
      address: c.address ?? `${c.type}.${c.name ?? 'x'}`,
      mode: 'managed', type: c.type, name: c.name ?? 'x', provider_name: 'registry.terraform.io/hashicorp/aws',
      change: { actions: c.actions, before: c.before ?? null, after: c.after ?? null, after_unknown: c.after_unknown ?? {}, before_sensitive: c.before_sensitive ?? {}, after_sensitive: c.after_sensitive ?? {}, ...(c.replace_paths ? { replace_paths: c.replace_paths } : {}) },
    })),
    ...(configuration ? { configuration } : {}),
  };
}
export const policy = (...statements: any[]) => JSON.stringify({ Version: '2012-10-17', Statement: statements });
