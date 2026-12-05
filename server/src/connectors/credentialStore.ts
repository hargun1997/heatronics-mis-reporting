// ----------------------------------------------------------------------------
// Credential store — where live-source tokens live, server-side only.
//
// Secret Manager is used automatically whenever the app runs on GCP and can
// reach it: the project is auto-detected (env var or the metadata server), and
// a Save creates/updates one secret per connector (heatronics-connector-<id>)
// over the API — no manual env vars, no console work per token. The ONE thing
// that cannot be automated is granting the runtime service account permission
// to manage secrets: a service cannot grant itself IAM. So when Secret Manager
// is not yet accessible the store falls back to a temporary /tmp file (the only
// writable path on Cloud Run) and reports the exact service account + role to
// grant, after which it upgrades itself with no redeploy.
//
// Nothing here ever returns to the browser. The routes expose only whether a
// connector has credentials, never the values.
// ----------------------------------------------------------------------------

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Credentials } from './types.js';
import { SHARED_ONLY, sharedCredentials } from './sharedSecrets.js';

const LOCAL_FILE =
  process.env.CONNECTOR_STORE_FILE ||
  path.join(os.tmpdir(), 'heatronics-connector-credentials.json');

const SECRET_PREFIX = 'heatronics-connector-';
const secretName = (id: string) => `${SECRET_PREFIX}${id}`;

interface Backend {
  get(id: string): Promise<Credentials | null>;
  set(id: string, creds: Credentials): Promise<void>;
  remove(id: string): Promise<void>;
}

// ---- Local file backend ----------------------------------------------------

const fileBackend: Backend = {
  async get(id) {
    const all = await readFile();
    return all[id] ?? null;
  },
  async set(id, creds) {
    const all = await readFile();
    all[id] = creds;
    await writeFile(all);
  },
  async remove(id) {
    const all = await readFile();
    delete all[id];
    await writeFile(all);
  },
};

async function readFile(): Promise<Record<string, Credentials>> {
  try {
    const raw = await fs.readFile(LOCAL_FILE, 'utf8');
    return JSON.parse(raw) as Record<string, Credentials>;
  } catch {
    return {};
  }
}

async function writeFile(all: Record<string, Credentials>): Promise<void> {
  await fs.writeFile(LOCAL_FILE, JSON.stringify(all, null, 2), { mode: 0o600 });
}

// ---- GCP metadata detection ------------------------------------------------
//
// On Cloud Run the project id and the runtime service account are available
// from the metadata server, so neither has to be configured by hand.

async function metadata(suffix: string): Promise<string> {
  try {
    const res = await fetch(`http://metadata.google.internal/computeMetadata/v1/${suffix}`, {
      headers: { 'Metadata-Flavor': 'Google' },
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) return (await res.text()).trim();
  } catch {
    // Not on GCP, or metadata unreachable — treat as absent.
  }
  return '';
}

async function detectProject(): Promise<string> {
  return (
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    (await metadata('project/project-id'))
  );
}

async function detectServiceAccount(): Promise<string> {
  return metadata('instance/service-accounts/default/email');
}

// ---- Secret Manager backend ------------------------------------------------
//
// The SDK is imported lazily so the server starts without the package or GCP
// credentials present.

function secretManagerBackend(project: string): Backend {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let clientPromise: Promise<any> | null = null;
  const getClient = async () => {
    if (!clientPromise) {
      clientPromise = import('@google-cloud/secret-manager').then(
        (m) => new m.SecretManagerServiceClient(),
      );
    }
    return clientPromise;
  };

  const parent = `projects/${project}`;

  return {
    async get(id) {
      const client = await getClient();
      const name = `${parent}/secrets/${secretName(id)}/versions/latest`;
      try {
        const [version] = await client.accessSecretVersion({ name });
        const payload = version.payload?.data?.toString();
        return payload ? (JSON.parse(payload) as Credentials) : null;
      } catch (err: unknown) {
        if (isNotFound(err)) return null; // no credentials saved yet
        throw err;
      }
    },
    async set(id, creds) {
      const client = await getClient();
      const secretId = secretName(id);
      try {
        await client.createSecret({
          parent,
          secretId,
          secret: { replication: { automatic: {} } },
        });
      } catch (err: unknown) {
        if (!isAlreadyExists(err)) throw err; // already exists → just add a version
      }
      await client.addSecretVersion({
        parent: `${parent}/secrets/${secretId}`,
        payload: { data: Buffer.from(JSON.stringify(creds), 'utf8') },
      });
    },
    async remove(id) {
      const client = await getClient();
      try {
        await client.deleteSecret({ name: `${parent}/secrets/${secretName(id)}` });
      } catch (err: unknown) {
        if (!isNotFound(err)) throw err;
      }
    },
  };
}

function isNotFound(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 5;
}
function isAlreadyExists(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: number }).code === 6;
}
function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// ---- Backend resolution ----------------------------------------------------

interface Resolved {
  backend: Backend;
  name: 'secret-manager' | 'local-file';
  project: string;
  serviceAccount: string;
  /** Set when Secret Manager was expected but is not usable yet. */
  secretManagerError?: string;
}

let resolvedPromise: Promise<Resolved> | null = null;
let resolvedAt = 0;
let resolvedFailed = false;
/** A save that fell back to the temp file: keep that store for this instance so the saved values stay readable. */
let savedToFile = false;
/** A failed Secret Manager probe is tried again after this long (5 Dec 2026: one failed probe when a new revision started kept every
 *  connector "Not connected" on that instance until the next deploy: Tally read as having no host). A probe that worked is kept. */
export const STORE_RETRY_MS = 60_000;

function resolveStore(): Promise<Resolved> {
  if (resolvedPromise && resolvedFailed && Date.now() - resolvedAt > STORE_RETRY_MS && !savedToFile) resolvedPromise = null;
  if (!resolvedPromise) {
    resolvedAt = Date.now();
    resolvedFailed = false;
    resolvedPromise = (async () => {
      const [project, serviceAccount] = await Promise.all([detectProject(), detectServiceAccount()]);
      if (project) {
        const sm = secretManagerBackend(project);
        try {
          // Read probe: NOT_FOUND means we can reach Secret Manager (just no
          // secret yet); a permission / API-disabled error throws and we fall back.
          await sm.get('__healthprobe__');
          return { backend: sm, name: 'secret-manager' as const, project, serviceAccount };
        } catch (err) {
          resolvedFailed = true;
          return {
            backend: fileBackend,
            name: 'local-file' as const,
            project,
            serviceAccount,
            secretManagerError: errMsg(err),
          };
        }
      }
      // No project: on Cloud Run this is a metadata-server answer that did not come in time when the instance started (5 Dec 2026: a new
      // revision read every connector as "Not connected", so Send to Tally stayed off while Tally was open). Try again, as for a failed probe.
      if (process.env.K_SERVICE) resolvedFailed = true;
      return { backend: fileBackend, name: 'local-file' as const, project: '', serviceAccount, secretManagerError: process.env.K_SERVICE ? 'The Google Cloud project was not found when the server started. The server tries again.' : undefined };
    })();
  }
  return resolvedPromise;
}

/** Forget the cached resolution so a newly granted permission is picked up
 *  without a redeploy (the next op re-probes). */
export function refreshStore(): void {
  resolvedPromise = null;
}

// ---- Public API ------------------------------------------------------------

export async function getCredentials(id: string): Promise<Credentials | null> {
  return (await resolveStore()).backend.get(id);
}

export async function saveCredentials(id: string, creds: Credentials): Promise<void> {
  const r = await resolveStore();
  try {
    await r.backend.set(id, creds);
  } catch (err) {
    // Read access but no write permission (needs roles/secretmanager.admin):
    // downgrade this session to the temp file so the save still succeeds, and
    // record why, so the UI can show the one grant that makes it durable.
    if (r.name === 'secret-manager') {
      savedToFile = true;
      r.backend = fileBackend;
      r.name = 'local-file';
      r.secretManagerError = errMsg(err);
      await fileBackend.set(id, creds);
      return;
    }
    throw err;
  }
}

export async function removeCredentials(id: string): Promise<void> {
  await (await resolveStore()).backend.remove(id);
  // A card cleared on purpose also drops its last good copy (else the connector would keep running on it).
  if (LAST_GOOD_FIELDS[id] && process.env.K_SERVICE) {
    const { writeJson } = await import('../ingest/objectStore.js');
    await writeJson(lastGoodKey(id), null).catch(() => undefined);
  }
}

/**
 * Credentials provided as environment variables on the service — an alternative
 * durable home that needs no IAM grant. Naming: CONNECTOR_<ID>_<FIELD>, e.g.
 * CONNECTOR_SHOPIFY_CLIENTID. Env always wins over the stored value.
 */
export function envCredentials(id: string, fieldKeys: string[]): Credentials {
  const out: Credentials = {};
  for (const key of fieldKeys) {
    const envName = `CONNECTOR_${id.toUpperCase()}_${key.toUpperCase()}`;
    const v = process.env[envName];
    if (v != null && v !== '') out[key] = v;
  }
  return out;
}

/**
 * What a connector actually runs with: values saved on the Connectors page <
 * shared Heatronics secrets (the ones Ops uses, see sharedSecrets.ts) < env.
 * The shared secrets are the one source of truth across portals, so an old
 * token saved here can never mask the working one Ops uses. For SHARED_ONLY
 * connectors the saved value is not used at all.
 */
export async function getEffectiveCredentials(
  id: string,
  fieldKeys: string[],
): Promise<Credentials> {
  const [shared, storedRaw] = await Promise.all([
    sharedCredentials(id),
    storedWithRetry(id),
  ]);
  const stored: Credentials = {};
  // Shared-only connectors (Shiprocket) never use a copy saved on the Connectors page.
  if (!SHARED_ONLY.has(id)) for (const [k, v] of Object.entries(storedRaw ?? {})) if ((v ?? '').trim()) stored[k] = v;
  const out = { ...stored, ...shared, ...envCredentials(id, fieldKeys) };
  return withLastGood(id, out);
}

// ---- Not "Not connected" by mistake (founder, 5 Dec 2026: "the sync if i click gives up") -----------------------------
// On Cloud Run some instances read the Tally card as empty while others reached Tally (the P&L poll answered at 16:13
// IST, the TDS sync and the day check on another instance said "Add the host on Setup"). Two guards:
// 1. A missing or failed read on Cloud Run re-probes the store once (at most once a minute per connector) and reads again.
// 2. The plain connection fields of a connector (Tally host / port / company: no password) are kept in the ingest store
//    after every good read and used when this instance's read comes back empty. Secrets are never copied there.
const RETRY_GAP_MS = 60_000;
const lastRetry = new Map<string, number>();
async function storedWithRetry(id: string): Promise<Credentials | null> {
  const first = await getCredentials(id).catch(() => null);
  if (!process.env.K_SERVICE || (first && Object.values(first).some((v) => (v ?? '').trim()))) return first;
  const now = Date.now();
  if (now - (lastRetry.get(id) ?? 0) < RETRY_GAP_MS) return first;
  lastRetry.set(id, now);
  refreshStore();
  return getCredentials(id).catch(() => first);
}

/** Connection fields that are not secret and may be kept as a last good copy (connector id → fields). */
export const LAST_GOOD_FIELDS: Record<string, string[]> = { tally: ['host', 'port', 'company'] };
const lastGoodKey = (id: string) => `connectors/last-good-${id}`;
async function withLastGood(id: string, creds: Credentials): Promise<Credentials> {
  const fields = LAST_GOOD_FIELDS[id];
  if (!fields || !process.env.K_SERVICE) return creds;
  try {
    const { readJson, writeJson } = await import('../ingest/objectStore.js');
    const have = (k: string) => !!String(creds[k] ?? '').trim();
    if (have('host')) {
      const keep = Object.fromEntries(fields.filter(have).map((k) => [k, String(creds[k])]));
      const old = await readJson<Credentials | null>(lastGoodKey(id), null);
      if (JSON.stringify(old) !== JSON.stringify(keep)) await writeJson(lastGoodKey(id), keep);
      return creds;
    }
    const keep = await readJson<Credentials | null>(lastGoodKey(id), null);
    return keep ? { ...keep, ...Object.fromEntries(Object.entries(creds).filter(([, v]) => String(v ?? '').trim())) } : creds;
  } catch {
    return creds;
  }
}

/** True when this connector is running on the shared Heatronics secrets. */
export async function usesSharedSecrets(id: string): Promise<boolean> {
  return Object.keys(await sharedCredentials(id)).length > 0;
}

export interface StoreStatus {
  /** Which store is actually in use right now. */
  backend: 'secret-manager' | 'local-file';
  /** True when saves persist across restarts and redeploys. */
  durable: boolean;
  project: string;
  serviceAccount: string;
  /** Why Secret Manager is not active, when it was expected. */
  secretManagerError: string | null;
  /** The one-line grant that makes the store durable, when applicable. */
  grantHint: string | null;
}

export async function storeStatus(): Promise<StoreStatus> {
  const r = await resolveStore();
  const durable = r.name === 'secret-manager';
  let grantHint: string | null = null;
  if (!durable && r.project && r.serviceAccount) {
    grantHint =
      `gcloud projects add-iam-policy-binding ${r.project} ` +
      `--member=serviceAccount:${r.serviceAccount} --role=roles/secretmanager.admin`;
  }
  return {
    backend: r.name,
    durable,
    project: r.project,
    serviceAccount: r.serviceAccount,
    secretManagerError: r.secretManagerError ?? null,
    grantHint,
  };
}
