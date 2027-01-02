# Consensus & VDF Engines (`src/core/consensus/`)

This directory contains WorkSphere's distributed consensus, replication, verifiable delay function (VDF), and verifiable randomness modules. Most modules are re-exported from the barrel entry point [`index.ts`](./index.ts).

---

## Barrel Entry Point (`index.ts`)

[`index.ts`](./index.ts) re-exports 24 consensus and VDF modules and provides explicit disambiguating re-exports to resolve `TS2308` symbol collisions across modules:

- `DEFAULT_VDF_MODULUS` (from `PietrzakVDFEngine`)
- `QuorumCertificate` (type, from `BFTConsensusCoordinator`)
- `PipelinedBlock` (type, from `PipelinedBFTCoordinator`)
- `NodeId` (type, from `PipelineStateMachineReplication`)
- `DAGVertex` (type, from `BullsharkDAGCoordinator`)
- `EquivocationEvidence` (type, from `BFTStateCheckpointVerifier`)

> **Note:** [`ViewChangeManager.ts`](./ViewChangeManager.ts) is imported directly by [`BFTConsensusCoordinator.ts`](./BFTConsensusCoordinator.ts) and is not re-exported from `index.ts`.

---

## 1. BFT & Synchronous / Chained Consensus

| Module | Role | Primary Exported Types |
| :--- | :--- | :--- |
| [`BFTConsensusCoordinator.ts`](./BFTConsensusCoordinator.ts) | Multi-phase BFT consensus coordinator managing proposals, voting, quorum certificates, and view changes. | `BFTConsensusCoordinator`, `BFTPhase`, `BFTSigningInterface`, `BFTVerificationInterface`, `BFTVote`, `QuorumCertificate`, `ViewChangeCertificate`, `BlockProposal`, `ViewChangeMessage`, `BFTCoordinatorConfig` |
| [`PipelinedBFTCoordinator.ts`](./PipelinedBFTCoordinator.ts) | HotStuff / DiemBFT-style pipelined BFT coordinator with 3-chain finality commit rules, threshold QC aggregation, Pacemaker view sync, and monotonic locking. | `PipelinedBFTCoordinator`, `QuorumCertificate`, `PipelinedBlock`, `ValidatorVote`, `TimeoutCertificate`, `PipelinedBFTConfig` |
| [`HotStuff2ChainedEngine.ts`](./HotStuff2ChainedEngine.ts) | Malkhi–Nayak HotStuff-2 two-phase chained BFT engine reducing optimistic commit latency to 2-chain direct commits with `O(n)` authenticator complexity. | `HotStuff2ChainedEngine`, `HotStuff2Replica`, `HotStuff2QC`, `HotStuff2Block`, `HotStuff2Vote`, `HotStuff2TimeoutMsg`, `HotStuff2TimeoutCert`, `CommitResult` |
| [`TendermintRoundEngine.ts`](./TendermintRoundEngine.ts) | Tendermint BFT state machine (`propose → prevote → precommit → commit`) with `+2/3` weighted supermajority QCs, polka locking, and equivocation detection. | `TendermintRoundEngine`, `TendermintStep`, `ValidatorEntry`, `SignedVote`, `PolkaCertificate`, `CommitCertificate`, `EquivocationEvidence`, `RoundLockState` |
| [`ViewChangeManager.ts`](./ViewChangeManager.ts) | Cryptographic view-change timeout challenge and witness proof manager for BFT leader rotation. | `ViewChangeManager`, `ViewChangeTimeoutChallenge`, `TimeoutWitnessProof`, `CryptographicTimeoutEvidence`, `ChallengePayloadParams`, `TimeoutVerificationContext` |
| [`BFTStateCheckpointVerifier.ts`](./BFTStateCheckpointVerifier.ts) | Periodic immutable state checkpointing for BFT log garbage collection, light-client sync, equivocation slashing detection, and `2f + 1` weighted QC assembly. | `BFTStateCheckpointVerifier`, `CheckpointValidator`, `StateCheckpointProposal`, `CheckpointVote`, `EquivocationEvidence`, `CheckpointQuorumCertificate`, `CheckpointVerificationResult` |
| [`PipelineStateMachineReplication.ts`](./PipelineStateMachineReplication.ts) | Pipelined SMR engine with speculative command pipelining, state-hash commitment chaining, `2f + 1` QC aggregation, view changes, and snapshot compaction. | `PipelineStateMachineReplication`, `NodeId`, `CommandId`, `ViewNumber`, `SequenceNumber`, `SMRCommand`, `QuorumCertificate`, `PipelinedBlock`, `SMRSnapshot`, `PipelineSMROptions` |
| [`ThresholdEd25519Coordinator.ts`](./ThresholdEd25519Coordinator.ts) | Two-round threshold Ed25519 signing coordinator for distributed quorum signature generation across validator participants. | `ThresholdEd25519Coordinator`, `SessionPhase`, `SessionPhaseKey`, `SignerParticipant`, `NonceCommitment`, `SignatureShare`, `GroupSignature`, `ThresholdSession` |
| [`TwoPhaseCommitCoordinator.ts`](./TwoPhaseCommitCoordinator.ts) | Classic Two-Phase Commit (2PC) coordinator managing distributed atomic prepare/commit/abort transactions across participants. | `TwoPhaseCommitCoordinator`, `VoteResult`, `TransactionState`, `ParticipantNode`, `TransactionLogEntry` |

---

## 2. Asynchronous & DAG-Based Consensus

| Module | Role | Primary Exported Types |
| :--- | :--- | :--- |
| [`AsynchronousByzantineAgreement.ts`](./AsynchronousByzantineAgreement.ts) | Multi-round Binary Byzantine Agreement (BBA) and common coin generation via Pedersen VSS with `N >= 3f + 1` resilience under network asynchrony. | `AsynchronousByzantineAgreement`, `ABAFieldMath`, `NodeId`, `RoundNumber`, `EpochId`, `BinaryValue`, `BBAMessageType`, `BBAMessage`, `CoinShare`, `ABAConfig`, `ABADecision` |
| [`AsynchronousReliableBroadcast.ts`](./AsynchronousReliableBroadcast.ts) | Bracha / Cachin–Tessaro Asynchronous Reliable Broadcast (A-RBC) with erasure-coded chunking, Merkle proofs, and `VAL`/`ECHO`/`READY` phases (`N >= 3f + 1`). | `AsynchronousReliableBroadcastCluster`, `RBCNode`, `RBCErasureCoding`, `RBCMerkleTree`, `NodeId`, `BroadcastId`, `MerkleProof`, `ShardData`, `RBCValMessage`, `RBCEchoMessage`, `RBCReadyMessage`, `RBCMessage` |
| [`AsynchronousGradedAgreement.ts`](./AsynchronousGradedAgreement.ts) | Feldman–Micali / Canetti–Rabin Graded Agreement (Gradecast) primitive outputting `(value, grade)` tuples (`grade ∈ {0, 1, 2}`) for `n = 3f + 1` nodes. | `AsynchronousGradedAgreement`, `GradeLevel`, `GradedNode`, `GradedMessage`, `GradedOutput`, `GradedInvariantCheck` |
| [`AsynchronousEpochTransition.ts`](./AsynchronousEpochTransition.ts) | Asynchronous epoch reconfiguration and validator handshake coordinator for dynamic validator set rotation and stake handover without synchronized clocks. | `AsynchronousEpochTransition`, `ValidatorNode`, `EpochConfig`, `EpochHandshakeMessage`, `EpochTransitionCertificate`, `TransitionStatus` |
| [`AsynchronousSharedMempool.ts`](./AsynchronousSharedMempool.ts) | High-throughput asynchronous distributed mempool with Counting Bloom Filter deduplication, EIP-1559 priority fee ordering, per-sender nonces, and spam rate limiting. | `AsynchronousSharedMempool`, `MempoolBloomFilter`, `TxId`, `Address`, `MempoolTransaction` |
| [`BullsharkDAGCoordinator.ts`](./BullsharkDAGCoordinator.ts) | Narwhal / Bullshark DAG-based asynchronous atomic broadcast engine committing anchor causal subgraphs across certified rounds. | `BullsharkDAGCoordinator`, `BullsharkDAGCluster`, `NodeId`, `VertexId`, `DAGVertex`, `DAGCertificate`, `DAGVote` |
| [`MysticetiDAGCommitter.ts`](./MysticetiDAGCommitter.ts) | Mysticeti uncertified DAG Byzantine commit engine enabling 3-round optimal commit latency without synchronous certification rounds. | `MysticetiDAGCommitter`, `DAGBlock`, `LeaderDecision`, `WaveDecisionResult`, `CommittedSequence`, `EquivocationRecord` |
| [`DAGCausalOrderer.ts`](./DAGCausalOrderer.ts) | Deterministic DAG causal broadcast linearizer validating `2f + 1` parent quorum links, preventing per-round equivocation, and ordering committed histories. | `DAGCausalOrderer`, `DAGVertex`, `OrderedBatchOutput`, `CausalConsistencyReport` |

---

## 3. Raft Consensus & Storage

| Module | Role | Primary Exported Types |
| :--- | :--- | :--- |
| [`RaftConsensusEngine.ts`](./RaftConsensusEngine.ts) | Raft distributed consensus coordinator handling cluster topology, dynamic membership, linearizable proposal pipelining, split-vote mitigation, and health monitoring. | `RaftConsensusEngine`, `InMemoryRaftTransport`, `ClusterConfig`, `ProposeResult`, `ClusterNodeStatus`, `ClusterHealth` |
| [`RaftClusterNode.ts`](./RaftClusterNode.ts) | Individual Raft state-machine node implementing leader election (`RequestVote`), log replication (`AppendEntries`), and workspace reservation locks. | `RaftClusterNode`, `RaftRole`, `RaftTransport`, `RequestVoteRequest`, `RequestVoteResponse`, `AppendEntriesRequest`, `AppendEntriesResponse`, `ReservationLock`, `RaftCommandResult`, `RaftNodeState`, `RaftStateListener`, `RaftClusterNodeConfig` |
| [`RaftLogStorage.ts`](./RaftLogStorage.ts) | Persistent and in-memory Raft write-ahead log and metadata storage backends (`MemoryRaftLogStorage`, `IndexedDbRaftLogStorage`) for desk reservation commands. | `RaftLogStorage`, `MemoryRaftLogStorage`, `IndexedDbRaftLogStorage`, `ReserveDeskCommand`, `ReleaseDeskCommand`, `NoopCommand`, `RaftCommand`, `RaftLogEntry`, `RaftMeta`, `RaftPersistentState`, `RaftLogStorageBackend`, `RaftLogStorageBackendKind`, `RaftLogStorageOptions` |

---

## 4. VDF, Delay Encryption & Verifiable Randomness

| Module | Role | Primary Exported Types |
| :--- | :--- | :--- |
| [`PietrzakVDFEngine.ts`](./PietrzakVDFEngine.ts) | Verifiable Delay Function using Pietrzak's recursive halving proof protocol over a 2048-bit RSA modulus (`x^(2^T) mod N`) with `O(log T)` verification. | `PietrzakVDFEngine`, `VDFGroupMath`, `VDFEvaluation`, `VDFVerificationResult`, `DEFAULT_VDF_MODULUS` |
| [`WesolowskiVDFBeacon.ts`](./WesolowskiVDFBeacon.ts) | Wesolowski VDF randomness beacon with sequential time-lock evaluation and `O(log l)` verification over a 1024-bit RSA modulus. | `WesolowskiVDFBeacon`, `VDFEvaluationResult`, `DEFAULT_VDF_MODULUS` |
| [`DelayEncryptionOrdering.ts`](./DelayEncryptionOrdering.ts) | Verifiable delay encryption and fair-ordering pipeline sealing mempool transactions in VDF time-lock puzzles with Wesolowski decryption proofs to mitigate MEV/front-running. | `DelayEncryptionOrdering`, `DelayEncryptionParams`, `TimeLockPuzzle`, `DelayEncryptedPayload`, `DelayDecryptionProof`, `OrderedExecutionResult`, `DEFAULT_DELAY_MODULUS` |
| [`VerifiableRandomBeacon.ts`](./VerifiableRandomBeacon.ts) | Distributed threshold Verifiable Random Beacon (drand-style) with threshold BLS aggregation, hash-chained randomness rounds, and round-based time-lock encryption over BN254. | `VerifiableRandomBeacon`, `BeaconFieldMath`, `BeaconShare`, `BeaconRound`, `TimeLockCiphertext`, `BEACON_PRIME` |
| [`VerifiableRandomSortition.ts`](./VerifiableRandomSortition.ts) | Algorand-style Chaum–Pedersen VRF cryptographic sortition and stake-weighted committee election over BN254 with `O(1)` peer verification. | `VerifiableRandomSortition`, `SortitionFieldMath`, `SortitionStakeHolder`, `VRFProof`, `SortitionTicket`, `SortitionVerificationResult`, `SORTITION_PRIME`, `SORTITION_GENERATOR` |

---

## Local Type Check

To verify the TypeScript modules in this directory locally without full build output, run:

    npx --quiet tsc --noEmit | Select-String -Pattern "src[/\\]core[/\\]consensus"

Expected output: no error lines.
