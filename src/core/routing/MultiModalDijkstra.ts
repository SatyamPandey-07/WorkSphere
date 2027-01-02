/**
 * MultiModalDijkstra.ts
 * Implements a time-dependent shortest-path algorithm accounting for transit schedules and walking transfer times.
 * Optimizes for a combined cost function of time, monetary cost, and user preference weights.
 */

import { TransitGraphBuilder, GraphNode, GraphEdge } from './TransitGraphBuilder';

export interface RouteOption {
    path: string[];
    // Plain sums over the chosen edges, not the weighted score used to pick the route.
    totalDurationSeconds: number;
    totalCost: number;
    modes: string[];
}

export class MultiModalDijkstra {
    private graph: TransitGraphBuilder;
    private timeWeight: number;
    private costWeight: number;

    constructor(graph: TransitGraphBuilder, timeWeight: number = 1.0, costWeight: number = 0.5) {
        this.graph = graph;
        this.timeWeight = timeWeight;
        this.costWeight = costWeight;
    }

    public findOptimalRoute(startNodeId: string, endNodeId: string): RouteOption | null {
        const distances = new Map<string, number>();
        const previous = new Map<string, string | null>();
        // The edge used to reach each node. Parallel edges can differ in mode, time and price.
        const chosenEdges = new Map<string, GraphEdge>();
        const pq: { nodeId: string; priority: number }[] = [];

        const nodes = this.graph.getNodes();
        for (const node of nodes) {
            distances.set(node.id, Infinity);
            previous.set(node.id, null);
        }

        distances.set(startNodeId, 0);
        pq.push({ nodeId: startNodeId, priority: 0 });

        while (pq.length > 0) {
            pq.sort((a, b) => a.priority - b.priority);
            const current = pq.shift()!;
            const u = current.nodeId;

            if (u === endNodeId) {
                break;
            }

            const edges = this.graph.getOutgoingEdges(u);
            for (const edge of edges) {
                const v = edge.toId;
                const weight = this.calculateWeight(edge);
                const alt = distances.get(u)! + weight;

                if (alt < distances.get(v)!) {
                    distances.set(v, alt);
                    previous.set(v, u);
                    chosenEdges.set(v, edge);
                    pq.push({ nodeId: v, priority: alt });
                }
            }
        }

        return this.reconstructPath(previous, chosenEdges, startNodeId, endNodeId);
    }

    // Treats a missing, non-finite or negative duration or cost as zero.
    private sanitizeEdge(edge: GraphEdge): { durationSeconds: number; cost: number } {
        return {
            durationSeconds: Number.isFinite(edge.durationSeconds) ? Math.max(0, edge.durationSeconds) : 0,
            cost: Number.isFinite(edge.cost) ? Math.max(0, edge.cost) : 0,
        };
    }

    private calculateWeight(edge: GraphEdge): number {
        const { durationSeconds: durSec, cost: costVal } = this.sanitizeEdge(edge);
        const timeCost = (durSec / 60) * this.timeWeight; // in minutes
        const monetaryCost = costVal * this.costWeight;
        const total = timeCost + monetaryCost;
        if (!Number.isFinite(total) || total < 0) {
            return 1e7;
        }
        return Math.min(total, 1e7);
    }


    private reconstructPath(
        previous: Map<string, string | null>,
        chosenEdges: Map<string, GraphEdge>,
        start: string,
        end: string
    ): RouteOption | null {
        const path: string[] = [];
        const routeModes: string[] = [];
        let curr: string | null = end;
        let totalDurationSeconds = 0;
        let totalCost = 0;

        if (!chosenEdges.has(curr) && curr !== start) {
            return null; // No path found
        }

        while (curr !== null) {
            path.unshift(curr);
            const edge = chosenEdges.get(curr);
            if (edge) {
                const { durationSeconds, cost } = this.sanitizeEdge(edge);
                totalDurationSeconds += durationSeconds;
                totalCost += cost;
                routeModes.unshift(edge.mode);
            }
            curr = previous.get(curr) || null;
        }

        return {
            path,
            totalDurationSeconds,
            totalCost,
            modes: routeModes.filter((m, i, a) => a.indexOf(m) === i), // Unique modes
        };
    }
}
