import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  User,
  xcss,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';

const cardStyle = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.medium',
  padding: 'space.200',
});

const STATUS_LOZENGE = {
  pending: { appearance: 'moved', label: 'Waiting for approval' },
  approved: { appearance: 'success', label: 'Approved' },
  rejected: { appearance: 'removed', label: 'Rejected' },
  expired: { appearance: 'default', label: 'Expired' },
  used: { appearance: 'default', label: 'Done' },
};

const OUTCOME_LOZENGE = {
  executed: { appearance: 'success', label: 'Executed' },
  held: { appearance: 'moved', label: 'Held for approval' },
  approved: { appearance: 'success', label: 'Approved' },
  declined: { appearance: 'removed', label: 'Rejected' },
  denied: { appearance: 'removed', label: 'Denied by policy' },
  refused: { appearance: 'removed', label: 'Refused at execution' },
  failed: { appearance: 'removed', label: 'Failed' },
};

async function call(name, payload = {}) {
  /** @type {any} */
  const result = await invoke(name, payload);
  if (!result?.ok) throw new Error(result?.error ?? 'Something went wrong.');
  return result.data;
}

function when(ms) {
  if (!ms) return null;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString();
}

function describe(approval) {
  if (approval.toStatus) return `Move ${approval.issueKey} to ${approval.toStatus}`;
  if (approval.comment !== null) return `Comment on ${approval.issueKey}`;
  return `${approval.tool} on ${approval.issueKey ?? 'an issue'}`;
}

function useLoader(name) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await call(name));
    } catch (e) {
      setError(e.message);
    }
  }, [name]);
  useEffect(() => { load(); }, [load]);
  return { data, setData, error, load };
}

function ApprovalCard({ approval, onChange }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const [outcome, setOutcome] = useState(null);
  const status = STATUS_LOZENGE[approval.status] ?? { appearance: 'default', label: approval.status };

  const act = async (name, payload, label) => {
    setBusy(label);
    setError(null);
    try {
      const data = await call(name, payload);
      if (name === 'runApproved') setOutcome(data);
      else onChange(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Box xcss={cardStyle}>
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Strong>{describe(approval)}</Strong>
          <Lozenge appearance={status.appearance}>{status.label}</Lozenge>
        </Inline>

        {approval.requestedBy ? (
          <Inline space="space.100" alignBlock="center">
            <Text>Asked for by</Text>
            <User accountId={approval.requestedBy} />
            <Text>through an agent</Text>
          </Inline>
        ) : null}

        {approval.reasons.length ? (
          <Stack space="space.050">
            <Text><Strong>Why it needs a second person</Strong></Text>
            {approval.reasons.map((reason) => <Text key={reason}>{`• ${reason}`}</Text>)}
          </Stack>
        ) : null}

        {approval.comment !== null ? <Text>{`Comment: “${approval.comment}”`}</Text> : null}
        {approval.context ? (
          <Text size="small">
            {`Approving covers the issue as it is now: ${approval.context.priority} priority, `
              + `${approval.context.fromStatus} → ${approval.context.toStatus}. If it changes before the action runs, the action is refused.`}
          </Text>
        ) : null}
        <Text size="small">{`Policy rule: ${approval.rule}`}</Text>
        {approval.status === 'pending' && when(approval.expiresAt) ? (
          <Text size="small">{`Decide by ${when(approval.expiresAt)}`}</Text>
        ) : null}
        {approval.status === 'approved' && when(approval.validUntil) ? (
          <Text size="small">{`The approval can be used until ${when(approval.validUntil)}`}</Text>
        ) : null}

        {approval.isRequester && approval.status === 'pending' ? (
          <SectionMessage appearance="information">
            <Text>You asked for this change, so a different project administrator has to approve it.</Text>
          </SectionMessage>
        ) : null}
        {!approval.isRequester && approval.status === 'pending' && !approval.canDecide ? (
          <Text size="small">Only project administrators can approve this.</Text>
        ) : null}

        {approval.canDecide ? (
          <ButtonGroup>
            <Button appearance="primary" isDisabled={Boolean(busy)}
              onClick={() => act('decideApproval', { approvalId: approval.id, decision: 'approve' }, 'approve')}>
              {busy === 'approve' ? 'Approving…' : 'Approve'}
            </Button>
            <Button appearance="subtle" isDisabled={Boolean(busy)}
              onClick={() => act('decideApproval', { approvalId: approval.id, decision: 'reject' }, 'reject')}>
              {busy === 'reject' ? 'Rejecting…' : 'Reject'}
            </Button>
          </ButtonGroup>
        ) : null}

        {approval.canRun && !outcome ? (
          <Button appearance="primary" isDisabled={Boolean(busy)}
            onClick={() => act('runApproved', { approvalId: approval.id }, 'run')}>
            {busy === 'run' ? 'Running…' : 'Run approved action'}
          </Button>
        ) : null}

        {outcome ? (
          <SectionMessage appearance={outcome.status === 'executed' ? 'success' : 'error'}>
            <Text>{outcome.message}</Text>
          </SectionMessage>
        ) : null}
        {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      </Stack>
    </Box>
  );
}

function Approvals() {
  const { data, setData, error, load } = useLoader('listApprovals');
  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;
  if (data === null) return <Spinner label="Loading approvals" />;
  const replace = (updated) => setData((list) => (list ?? []).map((a) => (a.id === updated.id ? updated : a)));
  return (
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="xsmall">Waiting for approval</Heading>
        <Button appearance="subtle" onClick={load}>Refresh</Button>
      </Inline>
      {data.length === 0
        ? <Text>No agent changes are waiting. Routine work goes through on its own; risky changes appear here.</Text>
        : data.map((a) => <ApprovalCard key={a.id} approval={a} onChange={replace} />)}
    </Stack>
  );
}

function AuditEntry({ entry }) {
  const outcome = OUTCOME_LOZENGE[entry.outcome] ?? { appearance: 'default', label: entry.outcome };
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Strong>{entry.change}</Strong>
          <Lozenge appearance={outcome.appearance}>{outcome.label}</Lozenge>
          <Text size="small">{when(entry.at)}</Text>
        </Inline>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {entry.requestedBy ? <><Text size="small">Asked by</Text><User accountId={entry.requestedBy} /></> : null}
          {entry.by ? <><Text size="small">Decided by</Text><User accountId={entry.by} /></> : null}
        </Inline>
        <Text size="small">
          {[entry.rule && `Rule: ${entry.rule}`, entry.approvalId && `Approval: ${entry.approvalId}`,
            entry.receiptId && `Receipt: ${entry.receiptId}`].filter(Boolean).join(' · ')}
        </Text>
        {entry.detail ? <Text size="small">{entry.detail}</Text> : null}
      </Stack>
    </Box>
  );
}

function AuditLog({ title }) {
  const { data, error, load } = useLoader('auditLog');
  if (error) return <SectionMessage appearance="warning"><Text>{error}</Text></SectionMessage>;
  if (data === null) return <Spinner label="Loading the audit log" />;
  return (
    <Stack space="space.150">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="xsmall">{title}</Heading>
        <Button appearance="subtle" onClick={load}>Refresh</Button>
      </Inline>
      {data.length === 0
        ? <Text>No agent changes recorded yet.</Text>
        : data.map((entry) => <AuditEntry key={`${entry.at}-${entry.change}-${entry.outcome}`} entry={entry} />)}
    </Stack>
  );
}

function App() {
  const [onIssue, setOnIssue] = useState(null);
  useEffect(() => {
    view.getContext().then((context) => setOnIssue(Boolean(context?.extension?.issue))).catch(() => setOnIssue(false));
  }, []);
  if (onIssue === null) return <Spinner label="Loading" />;

  if (onIssue) {
    return (
      <Stack space="space.300">
        <Approvals />
        <AuditLog title="History of agent changes on this issue" />
      </Stack>
    );
  }
  return (
    <Stack space="space.200">
      <Heading size="medium">Change control for AI agents</Heading>
      <Text>Routine work flows. Risky changes need a second person. Every change is provable.</Text>
      <Tabs id="change-control">
        <TabList>
          <Tab>Waiting for approval</Tab>
          <Tab>Audit log</Tab>
        </TabList>
        <TabPanel><Box paddingBlock="space.200"><Approvals /></Box></TabPanel>
        <TabPanel><Box paddingBlock="space.200"><AuditLog title="Every agent change on this site" /></Box></TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
