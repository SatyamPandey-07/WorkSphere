# LatticeSignatureVerifier (Post-Quantum ML-DSA / CRYSTALS-Dilithium)

Concise reference for WorkSphere's post-quantum lattice signature verification primitives in [`src/core/crypto/LatticeSignatureVerifier.ts`](../../src/core/crypto/LatticeSignatureVerifier.ts) (based on NIST FIPS 204 / CRYSTALS-Dilithium over $R_q = \mathbb{Z}_q[X]/(X^{256} + 1)$).

---

## 1. Ring & Parameter Sets

All arithmetic operates over $R_q = \mathbb{Z}_q[X]/(X^{N} + 1)$ with:
- **`DILITHIUM_Q`**: `8380417` ($2^{23} - 2^{13} + 1$)
- **`DILITHIUM_N`**: `256`

| Constant | Security Level | `k` (rows) | `l` (cols) | `eta` | `gamma1` | `gamma2` | `beta` | `omega` (max hints) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `DILITHIUM_2` | NIST Level 2 | `4` | `4` | `2` | `131072` ($2^{17}$) | `95232` ($(q-1)/88$) | `78` | `80` |
| `DILITHIUM_3` *(default)* | NIST Level 3 | `6` | `5` | `4` | `524288` ($2^{19}$) | `261888` ($(q-1)/32$) | `196` | `55` |
| `DILITHIUM_5` | NIST Level 5 | `8` | `7` | `2` | `524288` ($2^{19}$) | `261888` ($(q-1)/32$) | `120` | `75` |

---

## 2. Keygen, Signing & Challenge Sampling

`LatticeSignatureVerifier` is a **verification engine**; it does not implement full secret-key (`s1`, `s2`) keygen or production signing, but it provides:

- **Synthetic Test Pair Generation (`generateMockSignedPair(message, params)`)**:
  - Generates a 32-byte random `seedRho` and a zeroed `t1` ($k \times N$) for `DilithiumPublicKey`.
  - Samples bounded response polynomials `z` ($l \times N$, coefficients in $[-\lfloor(\gamma_1 - \beta)/4\rfloor, \lfloor(\gamma_1 - \beta)/4\rfloor)$) and a zeroed hint matrix `h` ($k \times N$).
  - Expands $A = \text{expandMatrixA}(\text{seedRho}, k, l)$, computes $\mu = \text{SHA-256}(\text{seedRho} \parallel \text{message})$, derives `w1 = HighBits(A * z)`, and computes `c` via `sampleChallenge(mu, w1)` to return `{ publicKey, signature }`.
- **Challenge Sampling (`sampleChallenge(mu, w1Mat)`)**:
  - Hashes `mu` and `w1Mat` with SHA-256 to produce `challengeHash` (hex) and populates a sparse challenge polynomial `polyC` across 60 indexed positions with coefficients in $\{-1, 1\} \pmod q$.

---

## 3. Verification (`verify(publicKey, message, signature)`)

`verify` returns a `VerificationTelemetry` object (`valid`, `algorithm`, `verifiedAt`, `zInfinityNorm`, `zNormBound`, `hintWeight`, `maxHintWeight`, optional `error`) after executing:

1. **Response Norm Check**: Verifies `signature.z.length === l` and $\|z_i\|_\infty < \gamma_1 - \beta$ for all $i \in [0, l)$ using `PolyRing.infinityNorm`.
2. **Hint Weight Check**: Verifies `signature.h.length === k` and that the total number of `1`-bits in `signature.h` is $\le \omega$.
3. **Matrix Expansion**: Reconstructs $A \in R_q^{k \times l}$ deterministically via `expandMatrixA(publicKey.seedRho, k, l)` using `SHA-256(seedRho || row || col)`.
4. **Message Digest**: Computes $\mu = \text{SHA-256}(\text{seedRho} \parallel \text{message})$.
5. **High-Bit Reconstruction**: Computes $w' = A \cdot z - c \cdot t_1 \cdot (2\gamma_2)$ over $R_q$ (`PolyRing.mulPoly`, `addPoly`, `subPoly`) and applies `signature.h` via `PolyRing.applyHint` to recover `w1Prime`.
6. **Constant-Time Challenge Check**: Recomputes `expectedChallenge` from `sampleChallenge(mu, w1Prime)` and compares it against `signature.c` in constant time.

---

## 4. Test Commands

Run the unit test suite (`src/__tests__/crypto/LatticeSignatureVerifier.test.ts`):

```bash
npx jest src/__tests__/crypto/LatticeSignatureVerifier.test.ts
```

Or via npm:

```bash
npm test -- src/__tests__/crypto/LatticeSignatureVerifier.test.ts
```
