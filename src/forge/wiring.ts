import api, { route } from '@forge/api';
import { createApprovalPage } from '../approval-page/service';
import { CATALOG, POLICY } from '../app-config';
import { createApprovals } from '../gate/approvals';
import { createAuditLog } from '../gate/audit';
import { createLocalDecider } from '../gate/local-decider';
import { createKvsStore } from './kvs-store';

// One place that builds the app's parts on Forge, so the Rovo actions and
// the approval page share the same storage and rules.

const store = createKvsStore();

export const approvals = createApprovals({ store });

export const audit = createAuditLog({ store });

export const decider = createLocalDecider({ catalog: CATALOG, policy: POLICY, approvals, audit });

// Asked as the person viewing the page (asUser), so Jira answers for them.
export async function isJiraAdmin(): Promise<boolean> {
  const response = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    console.warn('Permission check failed with HTTP', response.status);
    return false;
  }
  const body = (await response.json()) as { permissions?: { ADMINISTER?: { havePermission?: boolean } } };
  return body.permissions?.ADMINISTER?.havePermission === true;
}

export const approvalPage = createApprovalPage({
  approvals,
  catalog: CATALOG,
  isApprover: () => isJiraAdmin(),
  audit,
});
