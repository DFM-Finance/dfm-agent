import { DEFAULT_REBALANCER_PROGRAM } from './owner-rebalance-verify.js';

/**
 * Next-step text for the two slippage outcomes of an app-wallet rebalance.
 * The API already says what happened (409 `SLIPPAGE_EXCEEDED`, or a result with
 * `partialRebalance`); this adds what an outside agent does next, and the one
 * rule that never bends: raising slippage is the owner's call (D46).
 */

/** The ladder the app offers for a rebalance (bps); the tool's ceiling is the last step. */
export const REBALANCE_SLIPPAGE_LADDER_BPS = [25, 50, 100, 200, 300] as const;

export interface PartialRebalance {
  legsLanded: number;
  legsTotal: number;
  stuckMint: string;
  reason: 'slippage' | 'other';
  slippageBps: number;
}

const pct = (bps: number) => `${+(bps / 100).toFixed(2)}%`;

export function nextRebalanceSlippageBps(usedBps: number): number | null {
  return REBALANCE_SLIPPAGE_LADDER_BPS.find((s) => s > usedBps) ?? null;
}

const LADDER_TEXT = REBALANCE_SLIPPAGE_LADDER_BPS.map(pct).join(' → ');
// The MCP cannot check this: it is the agent's rule (Kim enforces it with a confirm card above the user's default).
const ASK_OWNER = `Raise slippage only after the owner says yes (the MCP does not check this: it is your rule), one step at a time (${LADDER_TEXT}); never on your own.`;

/** What to do after `rebalance_to_targets` returned a `partialRebalance`. */
export function partialRebalanceNextStep(p: PartialRebalance): string {
  const head = `${p.legsLanded} of ${p.legsTotal} swaps landed (real progress); the one for ${p.stuckMint} did not. The fund is not converged and deposits stay blocked until it is. `;
  if (p.reason !== 'slippage') {
    return (
      head +
      'Re-run rebalance_to_targets: it re-plans only what is left from the new balances. If the same swap keeps failing it likely has no route: tell the owner. ' +
      'Setting that token to 0% is a basket change (update_vault_assets) and needs the owner to ask for it.'
    );
  }
  const next = nextRebalanceSlippageBps(p.slippageBps);
  return (
    head +
    `It stopped because the price moved past the ${pct(p.slippageBps)} max slippage. Re-run rebalance_to_targets (re-plans only what is left) at the same slippage if the market calmed. ` +
    (next === null
      ? `${pct(p.slippageBps)} is the rebalance maximum: wait and retry later. `
      : `To finish now, ask the owner to loosen to ${pct(next)} (slippageBps: ${next}). ${ASK_OWNER} `) +
    'Do not set the token to 0% for a price move.'
  );
}

/** A hint for a failed write, or null when the message needs none. */
export function writeErrorHint(tool: string, message: string): string | null {
  if (/SLIPPAGE_EXCEEDED/.test(message)) {
    return (
      'Nothing was swapped and the fund is unchanged. Retry at the same slippage if the market calmed. ' +
      (tool === 'rebalance_to_targets'
        ? ASK_OWNER
        : 'Raise slippageBps only after the owner says yes (the MCP does not check this: it is your rule); never on your own.')
    );
  }
  // Cooldown is not slippage. Anchor codes 6000+ collide across programs
  // (0x1778 is also the zapper's VaultEmergencyRecovery and the vault's NoAssets),
  // so a hex code counts only when the rebalancer threw it. A bare hex with no
  // "Program <id> failed" line is attributed by the tool: only a rebalance can hit it.
  if (/RebalanceTooFrequent/.test(message) || isRebalancerCooldownHex(tool, message)) {
    return 'Cooldown, not slippage: wait for the vault\'s minimum rebalance interval, then re-run with the same slippage.';
  }
  // The vault\'s own cap, not a market move: higher slippage makes it worse.
  if (/SlippageExceedsMax/.test(message)) {
    return 'The slippageBps you passed is above this vault\'s own maximum. Lower it; do not raise it.';
  }
  return null;
}

const COOLDOWN_HEX = '0x1778';

function isRebalancerCooldownHex(tool: string, message: string): boolean {
  if (!message.includes(COOLDOWN_HEX)) return false;
  const thrower = new RegExp(`Program (\\w{32,44}) failed: custom program error: ${COOLDOWN_HEX}`).exec(message);
  return thrower ? thrower[1] === DEFAULT_REBALANCER_PROGRAM : tool === 'rebalance_to_targets';
}
