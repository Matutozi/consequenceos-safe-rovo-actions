import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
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
import type { PageData, RequestView } from '../approval-page/service';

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
        Actions that ConsequenceOS Guard held for a person to approve. An approval covers exactly the action and
        arguments shown, and lets it run once.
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
