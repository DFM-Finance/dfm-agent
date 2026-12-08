/**
 * Every MCP tool must say whether it reads or moves money (runnable:
 * `npx tsx src/mcp-server.tool-labels.test.ts`).
 *
 * Plugins and MCP hosts (AI SDK, Cursor, Claude) decide which tools to auto-run
 * from these hints. A tool with a missing hint defaults to "writes, destructive"
 * in the MCP spec, but a tool wrongly marked read-only would be auto-run with
 * money. So: all four hints and a title are explicit on every tool, the
 * read-only set is an explicit allowlist (a new tool is a write until it is
 * added here on purpose), and every fund mover is destructive and not read-only.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { server } from './mcp-server.js';

const READ_ONLY = new Set([
  'whoami', 'app_wallet', 'xp_status', 'list_app_wallet_assets', 'list_dtfs', 'get_vault',
  'discover_tokens', 'protocol_facts', 'get_token_price', 'zap_status', 'get_portfolio',
  'trader_profile', 'swap_quote',
]);
// Deliberate: close_empty_accounts and init_rebalancer sign and pay rent but are destructive:false, they only touch the caller's own wallets and vaults.
// Signs or moves funds (or can leave a fund unmanageable): never read-only, always destructive.
const MOVES_MONEY = new Set([
  'launch_vault', 'deposit', 'swap', 'redeem', 'withdraw_asset', 'app_wallet_withdraw',
  'app_wallet_fund', 'rebalance_to_targets', 'zap_v2_cancel', 'zap_v2_update_envelope',
  'update_vault_assets', 'transfer_admin', 'accept_admin_transfer', 'app_wallet_rearm',
]);

let failures = 0;
function check(cond: boolean, msg: string): void {
  if (!cond) { console.error(`  ✗ ${msg}`); failures++; }
}

const [ct, st] = InMemoryTransport.createLinkedPair();
await server.connect(st);
const client = new Client({ name: 'tool-labels-test', version: '0.0.0' });
await client.connect(ct);
const { tools } = await client.listTools();

for (const t of tools) {
  const a = t.annotations ?? {};
  for (const k of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const) {
    check(typeof a[k] === 'boolean', `${t.name}: ${k} must be an explicit boolean`);
  }
  check(typeof (a.title ?? t.title) === 'string' && (a.title ?? t.title)!.length > 0, `${t.name}: needs a title`);
  check(a.readOnlyHint === READ_ONLY.has(t.name), `${t.name}: readOnlyHint=${a.readOnlyHint} but the read-only allowlist says ${READ_ONLY.has(t.name)}`);
  check(!(a.readOnlyHint && a.destructiveHint), `${t.name}: cannot be both read-only and destructive`);
  if (MOVES_MONEY.has(t.name)) check(a.readOnlyHint === false && a.destructiveHint === true, `${t.name}: moves money, must be readOnly=false destructive=true`);
}
const names = new Set(tools.map((t) => t.name));
for (const n of [...READ_ONLY, ...MOVES_MONEY]) check(names.has(n), `${n}: listed in this test but no longer registered`);

console.log(`${tools.length} tools labelled, ${READ_ONLY.size} read-only, ${MOVES_MONEY.size} money movers`);
if (failures) { console.error(`${failures} label failure(s)`); process.exit(1); }
console.log('tool labels OK');
process.exit(0);
