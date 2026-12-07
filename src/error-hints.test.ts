/**
 * Slippage next-step text (runnable: `npx tsx src/error-hints.test.ts`).
 * Pins the ladder, the owner-consent rule (D46) and that a cooldown or a
 * vault-cap error never tells an agent to raise slippage.
 */
import { readFileSync } from 'node:fs';
import { DEFAULT_REBALANCER_PROGRAM, DTF_VAULT_PROGRAM } from './owner-rebalance-verify.js';
import { nextRebalanceSlippageBps, partialRebalanceNextStep, writeErrorHint } from './error-hints.js';

let failures = 0;
function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error(`  ✗ ${msg}`);
    failures++;
  } else console.log(`  ✓ ${msg}`);
}

assert(nextRebalanceSlippageBps(25) === 50, '0.25% → 0.5%');
assert(nextRebalanceSlippageBps(100) === 200, '1% → 2%');
assert(nextRebalanceSlippageBps(150) === 200, 'an off-ladder value goes to the next step up');
assert(nextRebalanceSlippageBps(300) === null, '3% is the ceiling');

const base = { legsLanded: 2, legsTotal: 5, stuckMint: 'MintX', slippageBps: 50 };
const slip = partialRebalanceNextStep({ ...base, reason: 'slippage' });
assert(slip.includes('2 of 5') && slip.includes('MintX'), 'names swaps done, total and the mint');
assert(slip.includes('1%') && slip.includes('slippageBps: 100'), 'offers the next step (0.5% → 1%)');
assert(/owner says yes/.test(slip), 'raising is the owner\'s call');
assert(/Do not set the token to 0%/.test(slip), 'a price move never suggests weight 0');

const top = partialRebalanceNextStep({ ...base, slippageBps: 300, reason: 'slippage' });
assert(/maximum/.test(top) && !/slippageBps: \d/.test(top), 'at 3% no further step is offered');

const other = partialRebalanceNextStep({ ...base, reason: 'other' });
assert(/no route/.test(other) && /owner to ask/.test(other) && !/slippageBps/.test(other), 'non-slippage stop: re-run, no slippage advice, weight 0 needs the owner');

const e409 = writeErrorHint('rebalance_to_targets', 'DFM API 409 on /agent/operating/execute: {"code":"SLIPPAGE_EXCEEDED"}') ?? '';
assert(/Nothing was swapped/.test(e409) && /owner says yes/.test(e409), 'SLIPPAGE_EXCEEDED: nothing moved, consent to raise');
assert(/Cooldown, not slippage/.test(writeErrorHint('rebalance_to_targets', 'custom program error: 0x1778') ?? ''), '0x1778 is the cooldown');
assert(/Cooldown/.test(writeErrorHint('rebalance_to_targets', 'RebalanceTooFrequent') ?? ''), 'RebalanceTooFrequent is the cooldown');
assert(/do not raise/.test(writeErrorHint('rebalance_to_targets', 'SlippageExceedsMax') ?? ''), 'vault max cap: lower, do not raise');
assert(writeErrorHint('deposit', 'blockhash expired') === null, 'unrelated errors get no hint');

// Class ⑪: an error code is read with the program that threw it. The IDL excerpt is a fixture inside agent/
// (not ../../contracts) because the publish workflow tests an isolated copy of agent/ only.
type Idl = { address: string; errors: { code: number; name: string }[] };
const programs: Record<string, Idl> = JSON.parse(readFileSync(new URL('./error-hints.programs.fixture.json', import.meta.url), 'utf8'));
const idl = (n: string): Idl => programs[n];
const rebalancer = idl('dtf_rebalancer');
const zapper = idl('dtf_zapper');
const vault = idl('dtf_vault');
const hexOf = (i: Idl, name: string) => `0x${(i.errors.find((e) => e.name === name)?.code ?? 0).toString(16)}`;
const thrown = (i: Idl, name: string) => `Program ${i.address} failed: custom program error: ${hexOf(i, name)}`;
const cooldownHex = hexOf(rebalancer, 'RebalanceTooFrequent');
assert(cooldownHex === '0x1778', 'IDL: RebalanceTooFrequent is 0x1778');
assert(DEFAULT_REBALANCER_PROGRAM === rebalancer.address && DTF_VAULT_PROGRAM === vault.address, 'the MCP rebalancer and vault ids are the IDL addresses');
assert(hexOf(zapper, 'VaultEmergencyRecovery') === cooldownHex && hexOf(vault, 'NoAssets') === cooldownHex, 'IDL: the zapper and the vault reuse 0x1778');
assert(/Cooldown/.test(writeErrorHint('rebalance_to_targets', thrown(rebalancer, 'RebalanceTooFrequent')) ?? ''), 'rebalancer 0x1778 (with its program) gets the cooldown hint');
assert(/Cooldown/.test(writeErrorHint('rebalance_to_targets', 'custom program error: 0x1778') ?? ''), 'bare 0x1778 on a rebalance gets it (only a rebalance can hit it)');
assert(writeErrorHint('deposit', thrown(zapper, 'VaultEmergencyRecovery')) === null, 'zapper 0x1778 on a deposit: no cooldown hint');
assert(writeErrorHint('redeem', thrown(vault, 'NoAssets')) === null, 'vault 0x1778 on a redeem: no cooldown hint');
assert(writeErrorHint('rebalance_to_targets', thrown(vault, 'NoAssets')) === null, 'another program\'s 0x1778 inside a rebalance: no cooldown hint');
assert(writeErrorHint('deposit', 'custom program error: 0x1778') === null, 'bare 0x1778 on a deposit: no hint');
assert(/SLIPPAGE_EXCEEDED/.test('DFM API 409: x (SLIPPAGE_EXCEEDED)') && /Nothing was swapped/.test(writeErrorHint('rebalance_to_targets', 'DFM API 409: The price moved (SLIPPAGE_EXCEEDED)') ?? ''), 'the polled-job error form carries the code');

if (failures > 0) {
  console.error(`\n${failures} check(s) FAILED`);
  process.exit(1);
}
