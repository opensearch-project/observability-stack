/** The Prometheus settings of a direct query data source. */
export interface PrometheusSource {
  RoleArn?: string;
  WorkspaceArn?: string;
}

export interface DataSource {
  DataSourceArn?: string;
  DataSourceType?: { Prometheus?: PrometheusSource };
}

/** The two data source calls the create path makes; index.ts backs them with the OpenSearch client. */
export interface DataSourceApi {
  add(name: string, prometheus: PrometheusSource, description?: string): Promise<DataSource>;
  get(name: string): Promise<DataSource>;
}

/** The service answers a duplicate name with HTTP 400 and the message "Datasource already exists." */
function alreadyExists(e: unknown): boolean {
  const { name, message } = (e ?? {}) as { name?: string; message?: string };
  return name === 'ConflictException' || /already exists/i.test(message ?? '');
}

/**
 * Creates the data source and returns its ARN.
 *
 * Data source names are unique in an account and Region, and this one comes from the stack name, so a data
 * source with the name can be there already: one a deleted stack left behind, or one made by hand or by another
 * tool. The stack must not take that one over. It connects to another workspace, so the stack's metrics pages
 * would read the wrong data or none, and deleting or rolling back the stack would delete a data source the
 * stack did not create.
 *
 * `ownedByStack` is true when CloudFormation already holds this name as the resource's physical ID (an Update
 * that keeps the name): then the existing data source is the stack's own and is returned as it is.
 */
export async function ensureDataSource(
  api: DataSourceApi,
  name: string,
  prometheus: PrometheusSource,
  description: string | undefined,
  ownedByStack: boolean,
): Promise<string | undefined> {
  try {
    return (await api.add(name, prometheus, description)).DataSourceArn;
  } catch (e) {
    if (!alreadyExists(e)) throw e;
  }
  const existing = await api.get(name);
  const current = existing.DataSourceType?.Prometheus;
  // The same role and workspace can only be this stack's: both are created by it. That is an earlier attempt
  // of this same request, whose data source was created before the attempt ended.
  const sameSource = current?.RoleArn === prometheus.RoleArn && current?.WorkspaceArn === prometheus.WorkspaceArn;
  if (ownedByStack || sameSource) return existing.DataSourceArn;
  throw new Error(
    `A direct query data source named '${name}' already exists and connects to another Prometheus workspace `
    + `(${current?.WorkspaceArn ?? 'unknown'}). This stack did not create it, so it was left unchanged. Delete it `
    + `(aws opensearch delete-direct-query-data-source --data-source-name ${name}) or use another stack name, `
    + 'then create the stack again.',
  );
}
