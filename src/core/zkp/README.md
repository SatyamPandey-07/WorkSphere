# Zero-Knowledge Proof Primitives (`src/core/zkp/`)

This directory contains the core zero-knowledge proof (ZKP) primitives used by WorkSphere to verify eligibility, shuffle integrity, and aggregated claims without revealing underlying private user data.

---

## 1. `ZKRangeVerifier`

Verifies that a committed secret value $x$ lies within an allowed interval $[a, b]$ without disclosing $x$.

### Inputs

| Type                  | Field                                  | Description                                                                    |
| :-------------------- | :------------------------------------- | :----------------------------------------------------------------------------- |
| **Public**            | `commitment` ($C$)                     | Binding hiding commitment to the secret value $x$ (e.g., Pedersen commitment). |
| **Public**            | `lowerBound` ($a$), `upperBound` ($b$) | Inclusive interval bounds enforced by the verifier.                            |
| **Public**            | `generators` / `domainTag`             | Group generators and protocol domain separator.                                |
| **Private (Witness)** | `value` ($x$)                          | Secret scalar satisfying $a \le x \le b$.                                      |
| **Private (Witness)** | `blinding` ($r$)                       | Randomness used to form the commitment $C$.                                    |

### Fiat-Shamir Transcript

Challenges are derived deterministically via a domain-separated hash transcript:

1. Absorb `domainTag`, `lowerBound`, `upperBound`, and `commitment`.
2. Absorb prover round-1 bit/decomposition commitments.
3. Squeeze scalar challenge(s) $c$ (reduced modulo the group order $q$).
4. Absorb prover responses and verify inner-product / algebraic consistency checks.

### Security Invariants

- **Soundness:** A prover cannot produce an accepting proof for $x \notin [a, b]$ except with negligible probability.
- **Zero-Knowledge:** Random blinding factors ($r$ and round-1 masks) ensure proofs reveal nothing about $x$ beyond $x \in [a, b]$.
- **Bounds Validation:** The verifier rejects degenerate ranges ($a > b$) and out-of-range group elements or scalars prior to verification.
- **Transcript Binding:** All public parameters and bounds are absorbed before squeezing challenges to prevent cross-context proof replay.

---

## 2. `ShuffleProofAccumulator`

Accumulates and verifies a verifiable shuffle of committed ciphertexts or encrypted entries (proving the output list is a permutation of the input list with fresh re-encryption/re-blinding, without revealing the permutation).

### Inputs

| Type                  | Field                              | Description                                               |
| :-------------------- | :--------------------------------- | :-------------------------------------------------------- |
| **Public**            | `inputCommitments` ($\{C_i\}$)     | Ordered list of original committed entries.               |
| **Public**            | `outputCommitments` ($\{C'_i\}$)   | Permuted and re-blinded list of committed entries.        |
| **Public**            | `accumulatorState`                 | Running digest/commitment tracking chained shuffle steps. |
| **Private (Witness)** | `permutation` ($\pi$)              | Secret bijection over $\{1, \dots, n\}$.                  |
| **Private (Witness)** | `reblindingFactors` ($\{\rho_i\}$) | Fresh randomness applied to each entry during shuffling.  |

### Fiat-Shamir Transcript

1. Absorb `domainTag`, list length $n$, and the full input/output commitment vectors.
2. Absorb the permutation commitment(s) and intermediate accumulator state.
3. Squeeze permutation challenge(s) $e, z$ used to bind the polynomial / product argument.
4. Absorb blinding responses and verify the accumulated product relation matches the challenged input/output evaluations.

### Security Invariants

- **Permutation Integrity:** Every output entry corresponds to a unique input entry; entries cannot be duplicated, dropped, or injected.
- **Unlinkability:** Fresh $\rho_i$ values ensure an observer cannot correlate input index $i$ with output index $\pi(i)$.
- **Accumulator Monotonicity:** State transitions are chained; omitting or reordering an intermediate proof step breaks verification.
- **Length Equality:** Verifier rejects any proof where $|\text{input}| \ne |\text{output}|$ or where $n = 0$.

---

## 3. `SubvectorAggregationProver`

Generates an aggregated proof over a selected subvector of committed claims or attributes so verifiers can check a batch statement in sublinear or compact form.

### Inputs

| Type                  | Field                                   | Description                                                      |
| :-------------------- | :-------------------------------------- | :--------------------------------------------------------------- |
| **Public**            | `vectorCommitment`                      | Root or vector commitment over the full claim vector.            |
| **Public**            | `selectedIndices` ($S$)                 | Subset of indices included in the aggregated proof.              |
| **Public**            | `claimedAggregate`                      | Public target/summary value derived from the selected subvector. |
| **Private (Witness)** | `subvectorValues` ($\{v_i\}_{i \in S}$) | Secret values at the selected positions.                         |
| **Private (Witness)** | `openingProofs` / `blindings`           | Opening witnesses binding each $v_i$ to the vector commitment.   |

### Fiat-Shamir Transcript

1. Absorb `domainTag`, `vectorCommitment`, `selectedIndices`, and `claimedAggregate`.
2. Absorb prover commitment(s) to the aggregated opening/blinding terms.
3. Squeeze random linear-combination challenge $\alpha$ (and powers $\alpha^k$ as needed) to fold individual checks safely.
4. Absorb the folded response and verify the aggregated opening against the commitment.

### Security Invariants

- **Binding to Commitment:** Only values actually committed in `vectorCommitment` at the declared `selectedIndices` can satisfy verification.
- **Index Uniqueness:** Duplicate or out-of-bounds indices in $S$ are rejected to prevent double-counting.
- **Cross-Claim Isolation:** Independent folding challenges ($\alpha$) prevent algebraic cancellation across maliciously crafted subvector elements.
- **Domain Separation:** Distinct transcript tags ensure proofs from `SubvectorAggregationProver` cannot be replayed as `ZKRangeVerifier` or `ShuffleProofAccumulator` proofs.

---

## Common Implementation Checklist

- Always validate that scalar inputs are canonical (in $[0, q - 1]$) and group points are on-curve and in the prime-order subgroup.
- Never reuse randomness/nonces across distinct proofs or transcript sessions.
- Use constant-time comparisons when comparing derived digests or serialized proof elements on sensitive paths.

---

## TypeScript Verification Status

Checked against `upstream/main`:

- `npx --quiet tsc --noEmit` reports **0 type errors** in `src/core/zkp/`, `src/lib/zkp/`, and `src/core/index.ts`.

### Local Type Check

To verify these directories locally without full build output, run:

    npx --quiet tsc --noEmit | grep -E "src/(core|lib)/zkp/|src/core/index\.ts"

Expected output: no error lines.
