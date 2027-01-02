/**
 * @file bench-zkp-batch.ts
 * @description CLI benchmark measuring throughput and latency (p50/p95) of
 * ZKRangeVerifier.verifyBatch and ShuffleProofAccumulator.verifyBatch (#11584).
 *
 * Usage:
 *   node --experimental-strip-types scripts/bench-zkp-batch.ts [options]
 *
 * Options:
 *   --count <n>         Number of proofs/layers per batch (default: 10)
 *   --iterations <n>    Number of timed verifyBatch iterations (default: 20)
 *   --warmup <n>        Number of warmup iterations before timing (default: 3)
 *   --bit-length <n>    Bit length for ZKRangeVerifier proofs (default: 16)
 *   --shuffle-size <n>  Ciphertexts per layer for ShuffleProofAccumulator (default: 8)
 *   --json              Output results as JSON
 *   --help, -h          Show this help message
 */

import { performance } from "node:perf_hooks";
import {
  ShuffleProofAccumulator,
  type ElGamalCiphertext,
} from "../src/core/zkp/ShuffleProofAccumulator.ts";
import {
  ZKScalarField,
  ZKRangeVerifier,
  type BulletproofRangeProof,
} from "../src/core/zkp/ZKRangeVerifier.ts";

export interface BenchmarkCliOptions {
  count: number;
  iterations: number;
  warmup: number;
  bitLength: number;
  shuffleSize: number;
  json: boolean;
  help: boolean;
}

export interface BenchmarkStats {
  name: string;
  batchCount: number;
  iterations: number;
  warmup: number;
  totalMs: number;
  meanMs: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  batchesPerSec: number;
  itemsPerSec: number;
}

function parsePositiveInt(raw: string, flag: string): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid value for ${flag}: "${raw}". Expected a positive integer.`);
  }
  return parsed;
}

export function parseCliArgs(argv: string[]): BenchmarkCliOptions {
  const options: BenchmarkCliOptions = {
    count: 10,
    iterations: 20,
    warmup: 3,
    bitLength: 16,
    shuffleSize: 8,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }
    if (arg === "--json") {
      options.json = true;
      continue;
    }

    const eqIdx = arg.indexOf("=");
    const flag = eqIdx >= 0 ? arg.slice(0, eqIdx) : arg;
    const inlineValue = eqIdx >= 0 ? arg.slice(eqIdx + 1) : undefined;

    const readValue = (): string => {
      if (inlineValue !== undefined) return inlineValue;
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${flag}`);
      }
      i += 1;
      return argv[i];
    };

    switch (flag) {
      case "--count":
        options.count = parsePositiveInt(readValue(), "--count");
        break;
      case "--iterations":
        options.iterations = parsePositiveInt(readValue(), "--iterations");
        break;
      case "--warmup": {
        const raw = readValue();
        const parsed = Number(raw);
        if (!Number.isInteger(parsed) || parsed < 0) {
          throw new Error(
            `Invalid value for --warmup: "${raw}". Expected a non-negative integer.`,
          );
        }
        options.warmup = parsed;
        break;
      }
      case "--bit-length":
        options.bitLength = parsePositiveInt(readValue(), "--bit-length");
        break;
      case "--shuffle-size":
        options.shuffleSize = parsePositiveInt(readValue(), "--shuffle-size");
        break;
      default:
        throw new Error(`Unknown option: ${arg}`);
    }
  }

  return options;
}

export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) return 0;
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  const idx = Math.max(0, Math.min(sorted.length - 1, rank));
  return sorted[idx];
}

function summarizeSamples(
  name: string,
  samplesMs: readonly number[],
  batchCount: number,
  warmup: number,
): BenchmarkStats {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const totalMs = samplesMs.reduce((acc, v) => acc + v, 0);
  const meanMs = totalMs / samplesMs.length;
  const p50Ms = percentile(sorted, 50);
  const p95Ms = percentile(sorted, 95);
  const minMs = sorted[0] ?? 0;
  const maxMs = sorted[sorted.length - 1] ?? 0;
  const totalSec = totalMs / 1000;
  const batchesPerSec = totalSec > 0 ? samplesMs.length / totalSec : 0;
  const itemsPerSec = batchesPerSec * batchCount;

  return {
    name,
    batchCount,
    iterations: samplesMs.length,
    warmup,
    totalMs,
    meanMs,
    minMs,
    p50Ms,
    p95Ms,
    maxMs,
    batchesPerSec,
    itemsPerSec,
  };
}

function benchmarkRangeVerifyBatch(options: BenchmarkCliOptions): BenchmarkStats {
  const commitments: bigint[] = [];
  const proofs: BulletproofRangeProof[] = [];
  const maxVal = (1n << BigInt(options.bitLength)) - 1n;

  for (let i = 0; i < options.count; i++) {
    const value = BigInt(i) % (maxVal + 1n);
    const gamma = ZKScalarField.randomScalar();
    commitments.push(ZKRangeVerifier.commitValue(value, gamma));
    proofs.push(ZKRangeVerifier.proveRange(value, gamma, options.bitLength));
  }

  for (let i = 0; i < options.warmup; i++) {
    const ok = ZKRangeVerifier.verifyBatch(commitments, proofs, options.bitLength);
    if (!ok) {
      throw new Error("ZKRangeVerifier.verifyBatch failed during warmup");
    }
  }

  const samplesMs: number[] = [];
  for (let i = 0; i < options.iterations; i++) {
    const start = performance.now();
    const ok = ZKRangeVerifier.verifyBatch(commitments, proofs, options.bitLength);
    const elapsedMs = performance.now() - start;
    if (!ok) {
      throw new Error(`ZKRangeVerifier.verifyBatch failed on iteration ${i}`);
    }
    samplesMs.push(elapsedMs);
  }

  return summarizeSamples(
    "ZKRangeVerifier.verifyBatch",
    samplesMs,
    options.count,
    options.warmup,
  );
}

function createCyclicPermutation(size: number, offset: number): number[] {
  const perm: number[] = new Array(size);
  for (let i = 0; i < size; i++) {
    perm[i] = (i + offset) % size;
  }
  return perm;
}

function benchmarkShuffleVerifyBatch(
  options: BenchmarkCliOptions,
): BenchmarkStats {
  const accumulator = new ShuffleProofAccumulator();
  const { publicKey } = accumulator.generateKeypair();

  const initialInput: ElGamalCiphertext[] = [];
  for (let i = 0; i < options.shuffleSize; i++) {
    initialInput.push(accumulator.encrypt(BigInt(i + 1), publicKey));
  }

  let currentInput = initialInput;
  for (let layerIdx = 0; layerIdx < options.count; layerIdx++) {
    const perm = createCyclicPermutation(options.shuffleSize, layerIdx + 1);
    const { shuffledCiphertexts, proof } = accumulator.createShuffle(
      currentInput,
      perm,
      publicKey,
      `bench-mixnode-${layerIdx}`,
      layerIdx,
    );
    accumulator.accumulateLayer(currentInput, shuffledCiphertexts, publicKey, proof);
    currentInput = shuffledCiphertexts;
  }

  for (let i = 0; i < options.warmup; i++) {
    const res = accumulator.verifyBatch(initialInput, publicKey);
    if (!res.valid || res.verifiedLayersCount !== options.count) {
      throw new Error(
        `ShuffleProofAccumulator.verifyBatch failed during warmup: ${res.errors.join("; ")}`,
      );
    }
  }

  const samplesMs: number[] = [];
  for (let i = 0; i < options.iterations; i++) {
    const start = performance.now();
    const res = accumulator.verifyBatch(initialInput, publicKey);
    const elapsedMs = performance.now() - start;
    if (!res.valid || res.verifiedLayersCount !== options.count) {
      throw new Error(
        `ShuffleProofAccumulator.verifyBatch failed on iteration ${i}: ${res.errors.join("; ")}`,
      );
    }
    samplesMs.push(elapsedMs);
  }

  return summarizeSamples(
    "ShuffleProofAccumulator.verifyBatch",
    samplesMs,
    options.count,
    options.warmup,
  );
}

function printHelp(): void {
  console.log(`Usage: node --experimental-strip-types scripts/bench-zkp-batch.ts [options]

Options:
  --count <n>         Number of proofs/layers per batch (default: 10)
  --iterations <n>    Number of timed verifyBatch iterations (default: 20)
  --warmup <n>        Number of warmup iterations before timing (default: 3)
  --bit-length <n>    Bit length for ZKRangeVerifier proofs (default: 16)
  --shuffle-size <n>  Ciphertexts per layer for ShuffleProofAccumulator (default: 8)
  --json              Output results as JSON
  --help, -h          Show this help message`);
}

function formatMs(value: number): string {
  return `${value.toFixed(3)} ms`;
}

function printHumanReport(
  options: BenchmarkCliOptions,
  results: readonly BenchmarkStats[],
): void {
  console.log(
    `ZKP Batch Verification Benchmark (count=${options.count}, iterations=${options.iterations}, warmup=${options.warmup})`,
  );
  console.log("=".repeat(84));

  for (const r of results) {
    console.log(`\n${r.name}`);
    console.log(`  Batch size : ${r.batchCount}`);
    console.log(`  p50        : ${formatMs(r.p50Ms)}`);
    console.log(`  p95        : ${formatMs(r.p95Ms)}`);
    console.log(`  mean       : ${formatMs(r.meanMs)} (min=${formatMs(r.minMs)}, max=${formatMs(r.maxMs)})`);
    console.log(`  throughput : ${r.itemsPerSec.toFixed(2)} items/s (${r.batchesPerSec.toFixed(2)} batches/s)`);
  }
  console.log("");
}

function main(): void {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const results = [
    benchmarkRangeVerifyBatch(options),
    benchmarkShuffleVerifyBatch(options),
  ];

  if (options.json) {
    console.log(JSON.stringify({ options, results }, null, 2));
  } else {
    printHumanReport(options, results);
  }
}

main();
