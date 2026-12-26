// @argus/chain-adapters — ChainAdapter interface (AGENTS.md §4.1).
//
// NOTE: All chain SDK imports (viem, web3.js, @solana/web3.js, etc.) must stay
// inside this package — nothing outside chain-adapters may import a chain SDK
// directly (AGENTS.md §11).

import type {
  DecisionPayload,
  DecisionRecord,
  LogFilter,
  VerifiedDecision,
  WalletSession,
} from "@argus/shared-types";

// Re-export shared types so consumers can import everything chain-related
// from a single package if they prefer.
export type { DecisionPayload, DecisionRecord, LogFilter, VerifiedDecision, WalletSession };
export { TransactionRevertedError } from "./verify";

/**
 * Chain-agnostic interface for on-chain operations (AGENTS.md §4.1).
 *
 * The orchestrator, UI, and consensus engine only ever talk to this interface —
 * never to a chain SDK directly. Each supported chain provides its own
 * implementation (AGENTS.md §2 principle 1, §4.1).
 *
 * Implementations must obey these constraints:
 * - The contract must never custody funds (§4.3, §9).
 * - The contract must accept a decision payload, emit an event, and do nothing
 *   else — no gatekeeping (§4.3).
 * - Failed operations must throw, never silently succeed (§2 principle 5).
 */
export interface ChainAdapter {
  /**
   * Unique identifier for the connected chain.
   *
   * Numeric for EVM chains (e.g., 1 for Ethereum mainnet),
   * string for non-EVM chains (e.g., "solana-mainnet").
   * Type is `number | string` to stay chain-agnostic until the chain
   * decision is finalized (§4.2).
   */
  readonly chainId: number | string;

  /**
   * Record a consensus decision on-chain.
   *
   * Must guarantee:
   * - The full DecisionPayload is persisted (emitted as an event) so it can
   *   be reconstructed via getDecisionLogs (§4.3, §6 explainability payload).
   * - The dataSnapshotHash and reasoningHash from the payload are stored
   *   on-chain for third-party verification (§2 principles 2–3, §7).
   * - No funds are moved or held (§4.3, §9).
   * - Returns only after the transaction is confirmed (finality).
   *
   * @param onSubmitted - Awaited after broadcast, before waiting for the receipt.
   * @throws If the transaction fails, the signer is unavailable, or the
   *         chain is unreachable. Must never silently drop a failure (§2 principle 5).
   */
  recordDecision(input: DecisionPayload, onSubmitted?: (txHash: string) => Promise<void>): Promise<{ txHash: string }>;

  /**
   * Retrieve historical decision records from on-chain event logs.
   *
   * Must guarantee:
   * - Each returned DecisionRecord is fully reconstructed from chain data —
   *   not from a mutable off-chain cache.
   * - Results match the provided filter criteria.
   * - Returns an empty array (not null/undefined) when no records match.
   *
   * Note: Once log volume grows, this may need an indexing layer behind it
   * rather than live getLogs scanning (§8).
   *
   * @param filter - Optional criteria to narrow results. If omitted, returns
   *                 all available records (subject to chain/RPC limits).
   */
  getDecisionLogs(filter?: LogFilter): Promise<DecisionRecord[]>;

  /**
   * Independently confirm a decision transaction (e.g. one signed by a user's
   * own wallet): it must be confirmed, successful, sent to the registry, and
   * carry a DecisionRecorded event matching `expected` field-for-field.
   *
   * @throws If any of those checks fail. Callers must never trust a
   *         client-supplied tx hash without this check.
   */
  verifyDecision(txHash: string, expected: DecisionPayload): Promise<VerifiedDecision>;

  /**
   * Get the native token balance of the given wallet address.
   *
   * Must guarantee:
   * - Returns the balance in the chain's smallest denomination (e.g., wei
   *   for EVM chains, lamports for Solana).
   * - Returns 0n for valid addresses with no balance, throws for invalid addresses.
   */
  getWalletBalance(address: string): Promise<bigint>;

  /**
   * Initiate a wallet connection for the current chain.
   *
   * Must guarantee:
   * - Returns a valid WalletSession with at minimum an address and chainId.
   * - Throws if the user rejects the connection or no wallet provider is available.
   *
   * Note: Production deployments must NOT use raw private key env vars —
   * use a proper signer service / HSM / relayer pattern (§9).
   */
  connectWallet(): Promise<WalletSession>;

  /**
   * Estimate the transaction fee for recording a decision.
   *
   * Must guarantee:
   * - Returns the estimated fee in the chain's smallest denomination.
   * - The estimate is for the specific payload provided, not a generic average.
   * - Cost estimation matters because this is a high-frequency logging use
   *   case where fees compound (§4.2).
   */
  estimateFee(input: DecisionPayload): Promise<bigint>;
}

export { MonadChainAdapter, monadChainAdapter } from "./monad";
export type { MonadChainAdapterConfig } from "./monad";
export { BrowserMonadChainAdapter, browserMonadChainAdapter } from "./browser-monad";
export {
  DEFAULT_MONAD_REGISTRY_ADDRESS,
  MONAD_TESTNET_CHAIN_ID,
  MONAD_TESTNET_HEX_CHAIN_ID,
  MONAD_TESTNET_EXPLORER_URL,
  REGISTRY_ABI,
  encodeDecision,
  explorerTxUrl,
} from "./registry";
export type { BrowserMonadConfig } from "./browser-monad";


