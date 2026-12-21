import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Code,
  DynamicTable,
  Heading,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  User,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { AuditView, PageData, RequestView } from '../approval-page/service';
import type { FactoryFloor, StageView } from '../approval-page/factory-floor';
import type { AuditEntry } from '../gate/audit';

// The "Agent approvals" page (jira:globalPage, UI Kit). It shows held agent
// actions and lets Jira administrators approve or reject them. Everything it
// shows and every decision goes through the resolver, which checks who is
// looking on the server; this page decides nothing by itself.

type Reply<T> = { ok: true; data: T } | { ok: false; error: string };
type Notice = { kind: 'success' | 'error'; text: string } | null;

const card = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.200',
});

const stageCard = xcss({
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'border.radius',
  padding: 'space.150',
  width: '260px', // the same for every stage, so the cards line up
});

// Calls the resolver. invoke() returns the resolver's reply as is (or as
// { body } when metadata is requested); anything else becomes an error.
async function call<T>(key: string, payload?: Record<string, unknown>): Promise<Reply<T>> {
  try {
    const response: unknown = await invoke(key, payload);
    const reply = response && typeof response === 'object' && 'body' in response ? response.body : response;
    if (reply && typeof reply === 'object' && 'ok' in reply) return reply as Reply<T>;
  } catch {
    // fall through
  }
  return { ok: false, error: 'The app did not answer. Try again.' };
}

function when(ms: number): string {
  return new Date(ms).toLocaleString();
}

function RequestCard(props: {
  request: RequestView;
  canDecide: boolean;
  busy: boolean;
  onDecide: (id: string, decision: 'approve' | 'reject') => void;
}) {
  const { request: r, canDecide, busy, onDecide } = props;
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Lozenge appearance="moved">Waiting for approval</Lozenge>
          {r.level === 'irreversible' ? <Lozenge appearance="removed">Cannot be undone</Lozenge> : null}
          {r.score !== null ? <Text>Consequence score {r.score}/100</Text> : null}
        </Inline>
        <Heading size="small">{r.summary}</Heading>
        <Inline space="space.050" alignBlock="center">
          <Text>Asked for by</Text>
          <User accountId={r.requestedBy} />
          <Text>on {when(r.createdAt)}</Text>
        </Inline>
        <Text>
          <Strong>Why it was held:</Strong> {r.reasons.join(' ')}
        </Text>
        {r.scoreParts.length > 0 ? (
          <Stack space="space.050">
            <Text>
              <Strong>How the score was worked out:</Strong>
            </Text>
            {r.scoreParts.map((p) => (
              <Text key={p.label}>
                {p.points > 0 ? `+${p.points}` : '·'} {p.label}
              </Text>
            ))}
            {r.score === 100 && r.scoreParts.reduce((n, p) => n + p.points, 0) > 100 ? (
              <Text size="small">Capped at 100.</Text>
            ) : null}
          </Stack>
        ) : null}
        <Text>
          Decide by {when(r.decideBy)}. Approval ID {r.id}.
        </Text>
        {r.isOwnRequest ? (
          <SectionMessage appearance="warning">
            <Text>This is your own request. You may approve it, and it will be recorded as self-approved.</Text>
          </SectionMessage>
        ) : null}
        {canDecide ? (
          <Inline space="space.100">
            <Button appearance="primary" isDisabled={busy} onClick={() => onDecide(r.id, 'approve')}>
              Approve
            </Button>
            <Button appearance="danger" isDisabled={busy} onClick={() => onDecide(r.id, 'reject')}>
              Reject
            </Button>
          </Inline>
        ) : null}
      </Stack>
    </Box>
  );
}

type LozengeAppearance = 'success' | 'moved' | 'removed' | 'default';

function outcome(e: AuditEntry): { label: string; appearance: LozengeAppearance } {
  if (e.type === 'approval-void') return { label: 'Did not take effect', appearance: 'default' };
  if (e.type === 'approval') {
    return e.decision === 'approved' ? { label: 'Approved', appearance: 'success' } : { label: 'Rejected', appearance: 'removed' };
  }
  if (e.verdict === 'allow') return { label: 'Allowed', appearance: 'success' };
  if (e.verdict === 'ask') return { label: 'Held', appearance: 'moved' };
  return { label: 'Denied', appearance: 'removed' };
}

function details(e: AuditEntry): string {
  if (e.type === 'approval-void') return `The decision above did not take effect: ${e.reason}`;
  if (e.type === 'approval') {
    if (e.actor !== e.requestedBy) return 'Decided on a request by someone else.';
    return e.selfApproved ? 'Decided on their own request (self-approved).' : 'Decided on their own request.';
  }
  const parts = [...e.reasons];
  if (e.approvedBy) parts.push(e.selfApproved ? 'Ran on a self-approval.' : 'Ran on an approval.');
  return parts.join(' ');
}

// The score a decision was made on, and how it was worked out. Approvals
// and entries without a score show a dash.
function ScoreCell({ entry: e }: { entry: AuditEntry }) {
  if (e.type !== 'decision' || e.score === null) return <Text>—</Text>;
  const parts = (e.scoreParts ?? []).filter((p) => p.points > 0);
  return (
    <Stack space="space.050">
      <Text>{e.score}/100</Text>
      {parts.length > 0 ? <Text size="small">{parts.map((p) => `+${p.points} ${p.label}`).join(' · ')}</Text> : null}
    </Stack>
  );
}

const VERDICT_LABEL = { allow: 'allowed', ask: 'held', deny: 'denied' } as const;

function StageCard({ stage: s }: { stage: StageView }) {
  const decided = s.approved + s.rejected;
  return (
    <Box xcss={stageCard}>
      <Stack space="space.100">
        <Heading size="xsmall">{s.label}</Heading>
        <Inline space="space.050" shouldWrap>
          <Lozenge appearance="success">{s.allowed} allowed</Lozenge>
          <Lozenge appearance="moved">{s.held} held</Lozenge>
          <Lozenge appearance="removed">{s.denied} denied</Lozenge>
        </Inline>
        <Text>
          {decided === 0
            ? 'No approvals yet.'
            : `${s.approved} approved, ${s.rejected} rejected; ${s.ranOnApproval} ran on an approval.`}
        </Text>
        {s.latest ? (
          <Text>
            Latest: {s.latest.summary} ({VERDICT_LABEL[s.latest.verdict]}
            {s.latest.score === null ? '' : `, score ${s.latest.score}`})
          </Text>
        ) : (
          <Text>Nothing yet.</Text>
        )}
      </Stack>
    </Box>
  );
}

function FloorSection({ floor }: { floor: FactoryFloor }) {
  return (
    <Stack space="space.150">
      <Heading size="small">Factory floor</Heading>
      <Text>
        What the agent did in each stage, from the audit log: {floor.decisions} decisions, {floor.held} held for a
        person, {floor.approvals} approved or rejected ({floor.onOwnRequest} by the person who asked).
      </Text>
      <Inline space="space.150" shouldWrap>
        {floor.stages.map((s) => (
          <StageCard key={s.stage} stage={s} />
        ))}
      </Inline>
    </Stack>
  );
}

function AuditSection({ audit }: { audit: AuditView }) {
  const { check } = audit;
  return (
    <Stack space="space.150">
      <Heading size="small">Audit log</Heading>
      <Text>
        Every decision the gate made and every approval, in order. Each entry holds the hash of the one before it, so
        changing any entry breaks the chain from that point.
      </Text>
      {check === null ? (
        <SectionMessage appearance="error">
          <Text>{audit.error}</Text>
        </SectionMessage>
      ) : check.ok ? (
        <SectionMessage appearance="success">
          <Text>Chain intact: all {check.count} entries checked.</Text>
        </SectionMessage>
      ) : (
        <SectionMessage appearance="error" title={`Chain broken at entry ${check.brokenAt}`}>
          <Text>
            {check.reason} Entries before {check.brokenAt} are intact; from {check.brokenAt} on they can't be trusted.
          </Text>
        </SectionMessage>
      )}
      {audit.recent.length === 0 ? null : (
        <DynamicTable
          caption={audit.total > audit.recent.length ? `Newest ${audit.recent.length} of ${audit.total} entries` : `All ${audit.total} entries`}
          rowsPerPage={10}
          head={{
            cells: [
              { key: 'seq', content: '#' },
              { key: 'at', content: 'When' },
              { key: 'what', content: 'What' },
              { key: 'who', content: 'Who' },
              { key: 'score', content: 'Score' },
              { key: 'outcome', content: 'Outcome' },
              { key: 'hash', content: 'Hash' },
            ],
          }}
          rows={audit.recent.map((e) => {
            const o = outcome(e);
            return {
              key: String(e.seq),
              cells: [
                { key: 'seq', content: String(e.seq) },
                { key: 'at', content: when(e.at) },
                {
                  key: 'what',
                  content: (
                    <Stack space="space.050">
                      <Text>{e.summary}</Text>
                      <Text size="small">{details(e)}</Text>
                    </Stack>
                  ),
                },
                { key: 'who', content: <User accountId={e.actor} /> },
                { key: 'score', content: <ScoreCell entry={e} /> },
                { key: 'outcome', content: <Lozenge appearance={o.appearance}>{o.label}</Lozenge> },
                { key: 'hash', content: <Code>{e.hash.slice(0, 12)}</Code> },
              ],
            };
          })}
        />
      )}
    </Stack>
  );
}

function App() {
  const [data, setData] = useState<PageData | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const reply = await call<PageData>('load');
    if (reply.ok) setData(reply.data);
    else setNotice({ kind: 'error', text: reply.error });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const decide = useCallback(
    async (id: string, decision: 'approve' | 'reject') => {
      setBusy(true);
      setNotice(null);
      const reply = await call<{ message: string }>('decide', { id, decision });
      setNotice(reply.ok ? { kind: 'success', text: reply.data.message } : { kind: 'error', text: reply.error });
      await load();
      setBusy(false);
    },
    [load],
  );

  return (
    <Stack space="space.200">
      <Text>
        Actions by the ConsequenceOS Factory agent that are waiting for a person to approve. An approval covers exactly the action and arguments shown, and lets it run once.
      </Text>
      {notice ? (
        <SectionMessage appearance={notice.kind === 'success' ? 'success' : 'error'}>
          <Text>{notice.text}</Text>
        </SectionMessage>
      ) : null}
      {data === null ? (
        notice ? null : <Spinner label="Loading requests" />
      ) : (
        <Stack space="space.200">
          {data.canDecide ? null : (
            <SectionMessage appearance="information">
              <Text>Only Jira administrators can approve or reject. You can see what is waiting.</Text>
            </SectionMessage>
          )}
          {data.requests.length === 0 ? (
            <Text>Nothing is waiting for approval.</Text>
          ) : (
            data.requests.map((r) => (
              <RequestCard key={r.id} request={r} canDecide={data.canDecide} busy={busy} onDecide={decide} />
            ))
          )}
          <Inline>
            <Button appearance="subtle" isDisabled={busy} onClick={() => load()}>
              Refresh
            </Button>
          </Inline>
          {data.audit?.floor ? <FloorSection floor={data.audit.floor} /> : null}
          {data.audit ? <AuditSection audit={data.audit} /> : null}
        </Stack>
      )}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
