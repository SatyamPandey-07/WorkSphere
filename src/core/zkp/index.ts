/**
 * @file index.ts
 * @description Barrel export for Zero-Knowledge Proof (ZKP) module in WorkSphere core.
 */

export * from './ZKMembershipVerifier';
export * from './ZKRangeVerifier';
export * from './OccupancyZKPProver';
export * from './ShufflingZKPProver';
export * from './ZKCredentialAccumulator';
export * from './SparseMerkleTree';
export * from './VerkleTree';
export * from './PoseidonCipher';
export * from './IPAPolynomialCommitment';
export * from './ShuffleProofAccumulator';
export * from './PolyEvalArgument';
export * from './IPAInnerProductRangeProver';
export * from './MembershipArgumentProver';
export * from './WaksmanShuffleNetwork';
export * from './LookupArgumentProver';
export * from './SparsePolyMultiplier';
export * from './BulletproofsVectorFolding';
export * from './SparseMatrixZKPProver';
export * from './MultiScalarExpArgument';
export * from './RangePartitionProver';
export * from './PermutationPolynomialArgument';
export * from './BilinearAccumulator';
export * from './LogarithmicLookupProver';
export * from './FoldingAccumulatorProver';
export * from './SetIntersectionArgument';
export * from './VerifiableSecretShuffle';
export * from './BatchedPoseidonTranscript';
export * from './SuccinctVectorCommitment';
export * from './DynamicMembershipMMR';
export * from './ZKProofCompositionEngine';
export * from './SubvectorAggregationProver';
export * from './VerifiableVectorShufflingProof';
export * from './CompressedPolyEvalArgument';
export * from './VerifiableStateTransitionProof';
export * from './NonInteractiveVectorCommitment';
export * from './SuccinctRecursiveRollupVerifier';
export * from './BlindPolynomialCommitment';
export * from './SuccinctMerkleMultiProof';
export * from './PairingInnerProductArgument';
export * from './MatrixVectorZKPProver';
export * from './ReedSolomonErasureProver';
export * from './SetDisjointnessProver';
export * from './PolynomialBatchOpeningProver';
export * from './Halo2AccumulatorProver';
export * from './PlookupTableProver';
export * from './UnivariateSumcheckProver';
export * from './BLSPoPAggregator';
export * from './RangeBitmapProver';
export * from './ThresholdReencryptionMix';
export * from './MultilinearExtensionProver';
export * from './PedersenBatchOpener';
export * from './InnerProductEqualityProver';
export * from './DistributedKeySwitching';
export * from './KZGDivisionWitnessProver';
export * from './VerifiableTimedSignature';
export * from './SparseVectorLookupProver';
export * from './NovaIVCStepVerifier';
export * from './DualVerifiableSecretSharing';
export * from './ZKInclusionAccumulator';
export * from './ThresholdAdaptorSignature';
export * from './GKRLayeredCircuitVerifier';
export * from './RingSignatureLinkableProver';
export * from './Groth16QAPVerifier';
export * from './PLONKPermutationProver';
export * from './FRILowDegreeTester';
export * from './ChaumPedersenBatchVerifier';
export * from './ZeroKnowledgeSetMembershipMerkle';
export * from './VerifiableEncryptionElGamal';
export * from './ThresholdBlindTokenIssuer';
export * from './RecursiveSNARKBridgeVerifier';
export * from './SuccinctZKStateRollupProver';
export * from './HomomorphicPedersenAuditProver';
export * from './ThresholdECDSAPresignatureVerifier';
export * from './VerifiableDelayFunctionWesolowski';
export * from './ZeroKnowledgeCredentialRevocationAccumulator';
export * from './ObliviousTransferBatchProver';
export * from './ZeroKnowledgeAuctionSealedBidProver';
export * from './VerifiableRandomFunctionECVRF';
export * from './ZeroKnowledgeVotingElGamalTally';
export * from './PedersenMerkleAuditTree';
export * from './DistributedDKGComplaintVerifier';
export * from './ThresholdDecryptionShareProver';
export * from './VerifiableShuffleReencryptionProver';
export * from './ConfidentialAssetTransferProver';
export * from './VerifiableTimedCommitmentProver';
export * from './ThresholdRingSignatureVerifier';
export * from './ZeroKnowledgeSetDifferenceProver';
export * from './ZeroKnowledgePolynomialInterpolationProver';
export * from './VerifiableSecretResharingProver';
export * from './ObliviousPseudoRandomFunctionProver';
export * from './ZeroKnowledgeMatrixMultiplicationProver';
export * from './IncrementalMerkleStateAccumulator';
export * from './ZeroKnowledgeEqualityDiscreteLogBatch';
export * from './ZeroKnowledgeRangeIntersectionProver';
export * from './ThresholdSignatureKeyRefreshProver';
export * from './ZeroKnowledgeGraphColoringProver';
export * from './BulletproofInnerProductVerifier';
export * from './ZeroKnowledgeMerkleSparseNonInclusionProver';
export * from './VerifiableThresholdRandomBeaconProver';

// Resolve duplicate names explicitly; the original modules remain available
// for callers that need a module-specific variant of one of these types.
export type { VerificationResult } from './ZKMembershipVerifier';
export {
  GENERATOR_G,
  GENERATOR_H,
} from './OccupancyZKPProver';
export type { PedersenCommitment } from './OccupancyZKPProver';
export { BN254_PRIME } from './ShufflingZKPProver';
export type { ShuffleProof } from './ShufflingZKPProver';
export { FoldingFieldMath } from './BulletproofsVectorFolding';
export {
  SHUFFLE_PRIME,
  ShuffleFieldMath,
} from './ShuffleProofAccumulator';
export type { ElGamalCiphertext } from './ShuffleProofAccumulator';
export type { InnerProductProof } from './ZKRangeVerifier';
export type { RelaxedR1CSInstance } from './FoldingAccumulatorProver';
export type { MembershipWitness } from './ZKCredentialAccumulator';
export type { BalanceConservationProof } from './SuccinctZKStateRollupProver';
export type { NonMembershipWitness } from './ZKInclusionAccumulator';
export type { ThresholdKeyShare } from './ThresholdECDSAPresignatureVerifier';
export type { BatchEvaluationProof } from './PolyEvalArgument';
export type { IPAFoldingRound } from './InnerProductEqualityProver';
