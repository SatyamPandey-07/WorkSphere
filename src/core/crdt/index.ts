/**
 * @file index.ts
 * @description Barrel export for Conflict-Free Replicated Data Types (CRDT) modules in WorkSphere core.
 */

export * from './DeltaSnapshotEngine';
export * from './DeltaCRDTStore';
export * from './CrdtVectorClock';
export {
  CrdtDocument,
  encodeVarInt,
  decodeVarInt,
  concatBuffers,
  encodeStringTable,
  decodeStringTable,
  extractTombstoneRanges,
  expandTombstoneRanges,
  encodeRleTombstones,
  decodeRleTombstones,
  encodeVectorClock,
  decodeVectorClock,
  encodeActiveElements,
  decodeActiveElements,
  encodeStateBinary,
  decodeStateBinary,
} from './CrdtDocument';
export type {
  OperationType as CrdtDocumentOperationType,
  CrdtOperation as CrdtDocumentOperation,
  CrdtState,
  HistoryEntry,
  PeerMessageType,
  PeerMessage,
  TombstoneRange,
} from './CrdtDocument';
export * from './ClipboardCRDT';
export * from './AwarenessProtocol';
export * from './StateGraphCRDT';
export * from './DeltaCRDTLog';
