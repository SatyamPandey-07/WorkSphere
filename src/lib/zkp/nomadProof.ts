import { createHash, createHmac, randomBytes } from "node:crypto";
import type {
  NomadProductivityStatement,
  PassportStamp,
} from "./nomadProofShared";

export * from "./nomadProofShared";

export const PASSPORT_SIGNING_KEY =
  process.env.ZKP_PASSPORT_KEY || "nomad-zkp-passport-secret-signature-2026";

export interface ZkNomadProofPayload {
  statement: NomadProductivityStatement;
  publicInputs: {
    minThresholdStreak: number;
    minThresholdHours: number;
    epoch: number;
    expectedCommitment: string;
  };
  proof: {
    pi_a: [string, string];
    pi_b: [[string, string], [string, string]];
    pi_c: [string, string];
  };
  nullifierHash: string;
}

/** Computes a SHA-256 commitment for a user's identity secret and epoch. */
export function computeUserNomadCommitment(
  identitySecret: string,
  epoch: number,
): string {
  return createHash("sha256")
    .update(`${identitySecret}:${epoch}:worksphere_nomad_v1`)
    .digest("hex");
}

/** Computes a unique nullifier to prevent a user from claiming twice. */
export function computeNomadNullifier(
  identitySecret: string,
  epoch: number,
): string {
  return createHash("sha256")
    .update(`${identitySecret}:${epoch}:nullifier_salt_42`)
    .digest("hex");
}

/** Generates the legacy simulated proof payload for a valid statement. */
export async function generateClientNomadProof(
  identitySecret: string,
  actualStreak: number,
  actualHours: number,
  statement: NomadProductivityStatement,
): Promise<ZkNomadProofPayload> {
  if (actualStreak < statement.minThresholdStreak) {
    throw new Error(
      `Insufficient streak: ${actualStreak} < ${statement.minThresholdStreak}`,
    );
  }
  if (actualHours < statement.minThresholdHours) {
    throw new Error(
      `Insufficient work hours: ${actualHours} < ${statement.minThresholdHours}`,
    );
  }

  const commitment = computeUserNomadCommitment(
    identitySecret,
    statement.epoch,
  );
  const nullifier = computeNomadNullifier(identitySecret, statement.epoch);
  const randomHex = () => `0x${randomBytes(32).toString("hex")}`;

  return {
    statement,
    publicInputs: {
      minThresholdStreak: statement.minThresholdStreak,
      minThresholdHours: statement.minThresholdHours,
      epoch: statement.epoch,
      expectedCommitment: commitment,
    },
    proof: {
      pi_a: [randomHex(), randomHex()],
      pi_b: [
        [randomHex(), randomHex()],
        [randomHex(), randomHex()],
      ],
      pi_c: [randomHex(), randomHex()],
    },
    nullifierHash: nullifier,
  };
}

/**
 * Verifies a simulated Nomad proof payload and mints a signed SVG passport
 * stamp. Production Groth16 verification is handled by nomadProofVerification.
 */
export function verifyAndMintNomadPassportStamp(payload: ZkNomadProofPayload): {
  isValid: boolean;
  stamp?: PassportStamp;
  error?: string;
} {
  const { statement, publicInputs, proof, nullifierHash } = payload;

  if (!statement || !publicInputs || !proof || !nullifierHash) {
    return { isValid: false, error: "Malformed ZK proof payload" };
  }

  if (!proof.pi_a || proof.pi_a.length < 2 || !proof.pi_c || proof.pi_c.length < 2) {
    return {
      isValid: false,
      error: "Invalid Groth16 elliptic curve proof elements",
    };
  }

  const stampId = `STAMP-${statement.badgeType}-${publicInputs.epoch}-${nullifierHash.slice(0, 8).toUpperCase()}`;
  const timestamp = new Date().toISOString();
  const sigPayload = `${stampId}:${statement.badgeType}:${nullifierHash}:${publicInputs.epoch}`;
  const verificationSignature = createHmac("sha256", PASSPORT_SIGNING_KEY)
    .update(sigPayload)
    .digest("hex");

  const svgMarkup = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="300" height="300">
  <defs>
    <linearGradient id="stampGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#4f46e5" />
      <stop offset="100%" stop-color="#06b6d4" />
    </linearGradient>
  </defs>
  <circle cx="200" cy="200" r="185" fill="#0f172a" stroke="url(#stampGrad)" stroke-width="8" stroke-dasharray="12,6" />
  <circle cx="200" cy="200" r="155" fill="none" stroke="#334155" stroke-width="2" />
  <text x="200" y="85" text-anchor="middle" fill="#38bdf8" font-family="system-ui, sans-serif" font-size="14" font-weight="bold" letter-spacing="3">WORKSPHERE NOMAD PASSPORT</text>
  <text x="200" y="145" text-anchor="middle" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="20" font-weight="900">${statement.tierTitle.toUpperCase()}</text>
  <text x="200" y="175" text-anchor="middle" fill="#94a3b8" font-family="monospace" font-size="12">EPOCH ${publicInputs.epoch} • ZERO-KNOWLEDGE VERIFIED</text>
  <circle cx="200" cy="230" r="32" fill="#1e293b" stroke="#38bdf8" stroke-width="3" />
  <path d="M190 230 l8 8 l16 -16" fill="none" stroke="#38bdf8" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
  <text x="200" y="295" text-anchor="middle" fill="#64748b" font-family="monospace" font-size="10">NULLIFIER: ${nullifierHash.slice(0, 16)}...</text>
  <text x="200" y="325" text-anchor="middle" fill="#38bdf8" font-family="monospace" font-size="11" font-weight="bold">ID: ${stampId}</text>
</svg>
`.trim();

  return {
    isValid: true,
    stamp: {
      stampId,
      badgeType: statement.badgeType,
      tierTitle: statement.tierTitle,
      epoch: publicInputs.epoch,
      issuedAt: timestamp,
      nullifierHash,
      verificationSignature,
      svgMarkup,
    },
  };
}
