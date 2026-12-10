import { OpenSearchClient, AddDirectQueryDataSourceCommand, DeleteDirectQueryDataSourceCommand, GetDirectQueryDataSourceCommand } from '@aws-sdk/client-opensearch';
import { withCfnResponse } from '../shared/cfn-response';
import { DataSourceApi, ensureDataSource } from './ensure';

const client = new OpenSearchClient();

const api: DataSourceApi = {
  add: async (DataSourceName, Prometheus, Description) => {
    const resp = await client.send(new AddDirectQueryDataSourceCommand({ DataSourceName, DataSourceType: { Prometheus }, Description }));
    return { DataSourceArn: resp.DataSourceArn };
  },
  get: async (DataSourceName) => {
    const resp = await client.send(new GetDirectQueryDataSourceCommand({ DataSourceName }));
    return { DataSourceArn: resp.DataSourceArn, DataSourceType: { Prometheus: (resp.DataSourceType as any)?.Prometheus } };
  },
};

export async function handler(event: any): Promise<any> {
  const { DataSourceName, DataSourceType, Description } = event.ResourceProperties;
  const requestType = event.RequestType;

  if (requestType === 'Create' || requestType === 'Update') {
    // An Update that keeps the name is about the data source this resource already created. An Update to a
    // new name is a new data source: CloudFormation deletes the old one afterwards.
    const ownedByStack = requestType === 'Update' && event.PhysicalResourceId === DataSourceName;
    const DataSourceArn = await ensureDataSource(api, DataSourceName, DataSourceType.Prometheus, Description, ownedByStack);
    return { PhysicalResourceId: DataSourceName, Data: { DataSourceArn } };
  }

  if (requestType === 'Delete') {
    try {
      await client.send(new DeleteDirectQueryDataSourceCommand({ DataSourceName: event.PhysicalResourceId }));
    } catch (e: any) {
      if (e.name === 'ResourceNotFoundException' || e.message?.includes('not found')) return;
      throw e;
    }
  }

  return { PhysicalResourceId: event.PhysicalResourceId };
}

/** Entry point when CloudFormation invokes the function directly. */
export const cfnHandler = withCfnResponse(handler);
