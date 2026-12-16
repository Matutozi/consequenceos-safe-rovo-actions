// The gate's vocabulary. Plain types with no Forge imports, shared by the
// policy, the deciders and the Forge handlers.

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

// How much damage an action can do, as in the ConsequenceOS engine.
export type Level = 'read' | 'reversible' | 'irreversible';

export type Verdict = 'allow' | 'ask' | 'deny';

// One request by an agent to run an action. Build it with makeActionCall
// (canonical.ts) so argsHash always matches args.
export interface ActionCall {
  actor: string; // Atlassian account ID of the person the agent acts for
  action: string; // action name, for example "bulk-transition"
  args: JsonObject;
  argsHash: string; // SHA-256 (hex) of the canonical JSON of { action, args }
  // What the app found out about the things the call touches (for example
  // each issue's priority and links), for scoring. Not part of the hash:
  // facts can change, so an approval re-checks the score instead.
  facts?: JsonObject;
}

// One line of a consequence score, for example { "1 Highest priority", 10 }.
export interface ScorePart {
  label: string;
  points: number;
}

export interface Decision {
  verdict: Verdict;
  rule: string | null; // the policy rule that decided, or null if none did
  reasons: string[]; // why, in words a person can read
  argsHash: string;
  level: Level | null;
  score: number | null; // consequence score 0-100
  scoreParts: ScorePart[]; // how the score was made up
  approvalId: string | null; // the approval request this decision waits on or used
  newRequest: boolean; // true only on the call that created that approval request
}

// The port. LocalDecider (in Forge) and EngineDecider (stretch) implement it;
// handlers and pages depend only on this.
export interface Decider {
  decide(call: ActionCall): Promise<Decision>;
}
